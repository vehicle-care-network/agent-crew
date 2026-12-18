// run_gemini in scripts/run/common.sh, run as a run script runs it: common.sh sourced in a temp checkout with
// this repo's scripts copied into `.crew` (as action.yml lays them), and a fake `gemini` first on PATH that records what it was started with.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { policyFor } from './gemini-policy.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const skip = spawnSync('which', ['jq']).status !== 0 && 'needs jq';
const IRIS = 'Bash,Read,Glob,Grep,Write'; // scripts/run/iris.sh

// Writes its argv (NUL-separated), the --policy file's path and content, the settings Gemini was pointed
// at and its stdin next to $FAKE_LOG, then prints two stream-json events and exits $FAKE_EXIT.
const FAKE = `#!/usr/bin/env bash
log="$FAKE_LOG"
printf '%s\\0' "$@" > "$log.argv"
prev=""
for a in "$@"; do
  if [ "$prev" = --policy ]; then printf '%s' "$a" > "$log.path"; cp "$a" "$log.policy"; fi
  prev="$a"
done
cat "$GEMINI_CLI_SYSTEM_SETTINGS_PATH" > "$log.settings"
cat > "$log.stdin"
echo '{"type":"init","model":"gemini-test"}'
echo '{"type":"result","status":"success"}'
exit "\${FAKE_EXIT:-0}"
`;

function run(tools, { exit = 0, before = '', turns = '120', link = false } = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'run-gemini-')));
  const repo = join(root, 'repo');
  const bin = join(root, 'bin');
  mkdirSync(repo);
  mkdirSync(bin);
  if (link) symlinkSync(join(here, '../..'), join(repo, '.crew'));
  else cpSync(join(here, '..'), join(repo, '.crew/scripts'), { recursive: true });
  writeFileSync(join(bin, 'gemini'), FAKE);
  chmodSync(join(bin, 'gemini'), 0o755);
  const log = join(root, 'fake');
  const script = `AGENT=iris; . .crew/scripts/run/common.sh; ${before}
run_gemini review "Review the PR" gemini-test ${turns} "${tools}" --extra arg
echo "exit=$CLAUDE_EXIT"`;
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, FAKE_LOG: log, FAKE_EXIT: String(exit), GITHUB_REPOSITORY: 'someone/somewhere', GH_TOKEN: 'none', PARAMS: '{}' };
  delete env.AGENT_HQ_URL;
  delete env.CLAUDE_MINUTES;
  const r = spawnSync('bash', ['-c', script], { cwd: repo, encoding: 'utf8', env, input: 'from stdin', timeout: 60 * 1000 });
  const read = (ext) => (existsSync(`${log}.${ext}`) ? readFileSync(`${log}.${ext}`, 'utf8') : null);
  return { ...r, out: r.stdout + r.stderr, repo, read };
}

test('starts gemini -p headless with the model, a .toml policy outside the checkout, and the turn cap', { skip }, () => {
  const r = run(IRIS);
  assert.equal(r.status, 0, r.out);
  assert.match(r.stdout, /^exit=0$/m);
  const argv = r.read('argv').split('\0').slice(0, -1);
  const path = r.read('path');
  assert.deepEqual(argv, ['-p', 'Review the PR', '--model', 'gemini-test', '--policy', path, '--output-format', 'stream-json', '--extra', 'arg']);
  assert.ok(!argv.some((a) => /^--allowed-?tools/i.test(a)), 'no --allowed-tools');
  assert.match(path, /\.toml$/, 'Gemini skips a --policy file whose name does not end in .toml');
  assert.ok(!path.startsWith(r.repo), 'the policy is outside the checkout');
  assert.equal(r.read('policy'), policyFor(IRIS));
  assert.deepEqual(JSON.parse(r.read('settings')), { model: { maxSessionTurns: 120 } });
  assert.equal(r.read('stdin'), '', "the run's stdin doesn't reach the prompt");
  assert.ok(!existsSync(dirname(path)), 'the temp dir is removed');
  assert.deepEqual(JSON.parse(readFileSync(join(r.repo, 'agent-out/execution.json'), 'utf8')), [
    { type: 'init', model: 'gemini-test' },
    { type: 'result', status: 'success' },
  ]);
  assert.match(r.stdout, /\[Iris\] Gemini: gemini-test, up to 120 turns/);
  assert.match(r.stdout, /\[Usage\] iris review:/);
});

test("Gemini's own failure doesn't fail the script: CLAUDE_EXIT holds it and a warning says so", { skip }, () => {
  const r = run(IRIS, { exit: 53 });
  assert.equal(r.status, 0, r.out);
  assert.match(r.stdout, /^exit=53$/m);
  assert.match(r.stdout, /::warning::\[Iris\] Gemini exited 53/);
});

test('a tool with no Gemini mapping ends the run before Gemini starts', { skip }, () => {
  const r = run('Read,mcp__playwright');
  assert.equal(r.status, 1, r.out);
  assert.match(r.stdout, /::error::\[Iris\] Iris can't run on Gemini: No Gemini mapping for mcp__playwright/);
  assert.equal(r.read('argv'), null, 'gemini never ran');
  assert.doesNotMatch(r.stdout, /^exit=/m);
});

test('a policy script that writes nothing (its main skipped behind a symlink) still ends the run', { skip }, () => {
  const r = run(IRIS, { link: true });
  assert.equal(r.status, 1, r.out);
  assert.match(r.stdout, /::error::\[Iris\] Iris can't run on Gemini: no policy was written/);
  assert.equal(r.read('argv'), null, 'gemini never ran');
});

test("a turn limit that isn't a number ends the run before Gemini starts", { skip }, () => {
  const r = run(IRIS, { turns: 'lots' });
  assert.equal(r.status, 1, r.out);
  assert.match(r.stdout, /::error::\[Iris\] Bad turn limit 'lots'/);
  assert.equal(r.read('argv'), null, 'gemini never ran');
});

test("a Claude run's effort level doesn't reach Gemini's usage line", { skip }, () => {
  const r = run(IRIS, { before: 'export AGENT_RUN_EFFORT=high' });
  assert.equal(r.status, 0, r.out);
  assert.match(r.stdout, /\[Usage\] iris review:/);
  assert.doesNotMatch(r.stdout, /effort/);
});
