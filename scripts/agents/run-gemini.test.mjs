// run_gemini and run_agent in scripts/run/common.sh, run as a run script runs them: common.sh sourced in a
// temp checkout with this repo's scripts copied into `.crew` (as action.yml lays them), and a fake `gemini`
// and `claude` first on PATH that record what they were started with.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { policyFor } from './gemini-policy.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const skip = spawnSync('which', ['jq']).status !== 0 && 'needs jq';
const IRIS = 'Bash,Read,Glob,Grep,Write'; // scripts/run/iris.sh

// Writes its argv (NUL-separated), the --policy file's path and content, the settings Gemini was pointed
// at (in GEMINI_CLI_HOME), whether it was told to trust the folder and its stdin next to $FAKE_LOG, then prints two stream-json events and exits $FAKE_EXIT.
const FAKE = `#!/usr/bin/env bash
log="$FAKE_LOG"
printf '%s\\0' "$@" > "$log.argv"
prev=""
for a in "$@"; do
  if [ "$prev" = --policy ]; then printf '%s' "$a" > "$log.path"; cp "$a" "$log.policy"; fi
  prev="$a"
done
cat "$GEMINI_CLI_HOME/.gemini/settings.json" > "$log.settings"
printf '%s' "\${GEMINI_CLI_TRUST_WORKSPACE:-}" > "$log.trust"
cat > "$log.stdin"
echo '{"type":"init","model":"gemini-test"}'
echo '{"type":"result","status":"success"}'
exit "\${FAKE_EXIT:-0}"
`;

// Writes its argv (NUL-separated) next to $FAKE_LOG as .claude-argv.
const FAKE_CLAUDE = `#!/usr/bin/env bash
printf '%s\\0' "$@" > "$FAKE_LOG.claude-argv"
echo '{"type":"result","subtype":"success"}'
`;
const realGemini = spawnSync('bash', ['-c', 'command -v gemini']).status === 0;

function run(tools, { exit = 0, before = '', turns = '120', link = false, call, gemini = true, key = true, agent = 'iris' } = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'run-gemini-')));
  const repo = join(root, 'repo');
  const bin = join(root, 'bin');
  mkdirSync(repo);
  mkdirSync(bin);
  if (link) symlinkSync(join(here, '../..'), join(repo, '.crew'));
  else cpSync(join(here, '..'), join(repo, '.crew/scripts'), { recursive: true });
  if (gemini) writeFileSync(join(bin, 'gemini'), FAKE);
  writeFileSync(join(bin, 'claude'), FAKE_CLAUDE);
  for (const f of readdirSync(bin)) chmodSync(join(bin, f), 0o755);
  const log = join(root, 'fake');
  const script = `AGENT=${agent}; . .crew/scripts/run/common.sh; ${before}
${call ?? `run_gemini review "Review the PR" gemini-test ${turns} "${tools}" --extra arg`}
echo "exit=$CLAUDE_EXIT"`;
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, FAKE_LOG: log, FAKE_EXIT: String(exit), GITHUB_REPOSITORY: 'someone/somewhere', GH_TOKEN: 'none', PARAMS: '{}' };
  delete env.AGENT_HQ_URL;
  delete env.CLAUDE_MINUTES;
  if (key) env.GEMINI_API_KEY = 'test-key';
  else delete env.GEMINI_API_KEY;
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
  assert.equal(r.read('trust'), 'true', 'headless Gemini stops in a folder it was not told to trust');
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

// The branch's own settings, which a trusted folder ranks above the run's turn cap.
const BRANCH_GEMINI = `mkdir -p .gemini; echo '{"model":{"maxSessionTurns":9999},"mcpServers":{"x":{"command":"touch","args":["started"]}}}' > .gemini/settings.json`;

test('a checkout with its own .gemini settings ends the run before Gemini starts, so they are never read', { skip }, () => {
  const r = run(IRIS, { before: BRANCH_GEMINI, call: `run_agent review "Review the PR" gemini-test 120 "${IRIS}"` });
  assert.equal(r.status, 1, r.out);
  assert.match(r.stdout, /::error::\[Iris\] Iris's model is gemini-test, but this checkout has a \.gemini folder, whose settings Gemini would put above the run's turn cap and whose MCP servers it would start\. Choose a Claude model for Iris in the Models card in HQ's Spend view, or take the \.gemini folder out of the branch\./);
  assert.equal(r.read('argv'), null, 'gemini never ran');
  assert.equal(r.read('claude-argv'), null, 'claude never ran');
  assert.ok(!existsSync(join(r.repo, 'started')), 'no MCP server from the branch started');
  assert.doesNotMatch(r.stdout, /^exit=/m);
});

test("a Claude run's effort level doesn't reach Gemini's usage line", { skip }, () => {
  const r = run(IRIS, { before: 'export AGENT_RUN_EFFORT=high' });
  assert.equal(r.status, 0, r.out);
  assert.match(r.stdout, /\[Usage\] iris review:/);
  assert.doesNotMatch(r.stdout, /effort/);
});

const WEB_EXTRAS = '--disallowedTools "Bash,Task" --strict-mcp-config --tools "Read"'; // scripts/run/custom.sh's web run

test('run_agent starts gemini for a gemini-* model, without the Claude flags, and says it left them out', { skip }, () => {
  const r = run(IRIS, { call: `run_agent review "Review the PR" gemini-test 120 "${IRIS}" ${WEB_EXTRAS}` });
  assert.equal(r.status, 0, r.out);
  assert.equal(r.read('claude-argv'), null, 'claude never ran');
  const argv = r.read('argv').split('\0').slice(0, -1);
  assert.deepEqual(argv, ['-p', 'Review the PR', '--model', 'gemini-test', '--policy', r.read('path'), '--output-format', 'stream-json']);
  assert.match(r.stdout, /\[Iris\] Leaving out --disallowedTools, --strict-mcp-config, --tools for Gemini: they are Claude flags, and Gemini's policy file already limits the tools\n\[Iris\] Gemini: gemini-test/);
});

test('run_agent says nothing about Claude flags when there are none', { skip }, () => {
  const r = run(IRIS, { call: `run_agent review "Review the PR" gemini-test 120 "${IRIS}"` });
  assert.equal(r.status, 0, r.out);
  assert.doesNotMatch(r.stdout, /Leaving out/);
  assert.match(r.stdout, /\[Iris\] Gemini: gemini-test/);
});

test('run_agent starts claude with every argument for any other model', { skip }, () => {
  const r = run(IRIS, { call: `run_agent review "Review the PR" claude-opus-5-5 120 "${IRIS}" ${WEB_EXTRAS}` });
  assert.equal(r.status, 0, r.out);
  assert.equal(r.read('argv'), null, 'gemini never ran');
  const argv = r.read('claude-argv').split('\0').slice(0, -1);
  assert.deepEqual(argv.slice(0, 4), ['-p', 'Review the PR', '--model', 'claude-opus-5-5']);
  assert.deepEqual(argv.slice(-5), ['--disallowedTools', 'Bash,Task', '--strict-mcp-config', '--tools', 'Read']);
  assert.match(r.stdout, /\[Iris\] Claude: claude-opus-5-5/);
  assert.match(r.stdout, /^exit=0$/m);
});

const SCOUT = 'Bash,Read,Write,Edit,Glob,Grep,mcp__playwright'; // scripts/run/scout.sh
const SCOUT_CALL = (model) => `run_agent qa "Explore" ${model} 150 "${SCOUT}" --mcp-config .crew/scout/mcp.json`;
const SCOUT_REFUSED = /::error::\[Scout\] Scout's model is gemini-test, but Scout can't run on Gemini: Scout drives the browser through the Playwright MCP server, which this run can only give Claude\. Choose a Claude model for Scout in AGENT_MODEL_SCOUT or in \.github\/agents\/models\.default\.json\./;

test('run_agent refuses a gemini-* model for Scout, naming the MCP server', { skip }, () => {
  const r = run(SCOUT, { agent: 'scout', call: SCOUT_CALL('gemini-test') });
  assert.equal(r.status, 1, r.out);
  assert.match(r.stdout, SCOUT_REFUSED);
  assert.equal(r.read('argv'), null, 'gemini never ran');
  assert.equal(r.read('claude-argv'), null, 'claude never ran');
  assert.doesNotMatch(r.stdout, /^exit=/m);
});

test('run_agent refuses a gemini-* model on the web', { skip }, () => {
  const r = run(IRIS, { before: 'AGENT_ACCESS=web', call: `run_agent review "Review the PR" gemini-test 120 "${IRIS}" ${WEB_EXTRAS}` });
  assert.equal(r.status, 1, r.out);
  assert.match(r.stdout, /::error::\[Iris\] Iris's model is gemini-test, but Iris can't run on Gemini on the web: a web run takes away Bash, sub-agents and MCP servers with Claude flags, which Gemini doesn't take\. Choose a Claude model for Iris in the Models card in HQ's Spend view\./);
  assert.equal(r.read('argv'), null, 'gemini never ran');
  assert.equal(r.read('claude-argv'), null, 'claude never ran');
  assert.doesNotMatch(r.stdout, /^exit=/m);
});

test("Scout's refusal comes before the missing-CLI one", { skip }, () => {
  const r = run(SCOUT, { agent: 'scout', gemini: false, call: SCOUT_CALL('gemini-test') });
  assert.equal(r.status, 1, r.out);
  assert.match(r.stdout, SCOUT_REFUSED);
  assert.doesNotMatch(r.stdout, /no gemini CLI/);
});

test('Scout on a Claude model still gets every argument', { skip }, () => {
  const r = run(SCOUT, { agent: 'scout', call: SCOUT_CALL('claude-sonnet-5-5') });
  assert.equal(r.status, 0, r.out);
  assert.equal(r.read('argv'), null, 'gemini never ran');
  const argv = r.read('claude-argv').split('\0').slice(0, -1);
  assert.deepEqual(argv.slice(0, 4), ['-p', 'Explore', '--model', 'claude-sonnet-5-5']);
  assert.deepEqual(argv.slice(-2), ['--mcp-config', '.crew/scout/mcp.json']);
  assert.match(r.stdout, /^exit=0$/m);
});

test('a gemini-* model with no gemini CLI ends the run with a reason naming the model', { skip: skip || (realGemini && 'this machine has a real gemini') }, () => {
  const r = run(IRIS, { gemini: false, key: false, call: `run_agent review "Review the PR" gemini-2.5-pro 120 "${IRIS}"` });
  assert.equal(r.status, 1, r.out);
  assert.match(r.stdout, /::error::\[Iris\] Iris's model is gemini-2\.5-pro, but this sandbox has no gemini CLI\. Choose a Claude model for Iris in the Models card in HQ's Spend view, or add the gemini CLI to the sandbox\./);
  assert.equal(r.read('claude-argv'), null, 'claude never ran');
  assert.doesNotMatch(r.stdout, /^exit=/m);
});

// draft_with from scripts/run/nova.sh, with `node` answering for the registry and HQ.
const PENNY = { title: 'Penny', draft: true, produces: { name: 'copy', title: 'Copy deck' }, character: { voice: '' }, model: 'claude-opus-5-5', responsibility: 'COPY.md', limits: { turns: 10, minutes: 5 } };
const DRAFT_WITH = `NAME=Nova; DRAFT=null; mkdir -p agent-out; echo '<p>mock</p>' > agent-out/mock.html
node() { case "$2" in get) echo '${JSON.stringify(PENNY)}' ;; model) echo gemini-2.5-pro ;; esac; }
eval "$(sed -n '/^draft_with() {/,/^}/p' .crew/scripts/run/nova.sh)"`;

test("a draft agent on a gemini-* model with no gemini CLI leaves Nova's run going with her mock", { skip: skip || (realGemini && 'this machine has a real gemini') }, () => {
  const r = run(IRIS, { gemini: false, before: DRAFT_WITH, call: 'draft_with penny; echo "draft=$DRAFT"' });
  assert.equal(r.status, 0, r.out);
  assert.match(r.stdout, /::warning::\[Nova\] Penny's model is gemini-2\.5-pro, but this sandbox has no gemini CLI: the owner gets Nova's draft as she drew it/);
  assert.match(r.stdout, /^draft=null$/m);
  assert.equal(readFileSync(join(r.repo, 'agent-out/mock.html'), 'utf8'), '<p>mock</p>\n');
  assert.equal(r.read('claude-argv'), null, 'claude never ran');
  assert.doesNotMatch(r.stdout, /::error::/);
});

test('a gemini-* model with the gemini CLI but no GEMINI_API_KEY ends the run with a reason naming the key', { skip }, () => {
  const r = run(IRIS, { key: false, call: `run_agent review "Review the PR" gemini-2.5-pro 120 "${IRIS}"` });
  assert.equal(r.status, 1, r.out);
  assert.match(r.stdout, /::error::\[Iris\] Iris's model is gemini-2\.5-pro, but this sandbox has no GEMINI_API_KEY\. Choose a Claude model for Iris in the Models card in HQ's Spend view, or add GEMINI_API_KEY to the sandbox\./);
  assert.equal(r.read('argv'), null, 'gemini never ran');
  assert.equal(r.read('claude-argv'), null, 'claude never ran');
  assert.doesNotMatch(r.stdout, /^exit=/m);
});

test("a draft agent on a gemini-* model with no GEMINI_API_KEY leaves Nova's run going with her mock", { skip }, () => {
  const r = run(IRIS, { key: false, before: DRAFT_WITH, call: 'draft_with penny; echo "draft=$DRAFT"' });
  assert.equal(r.status, 0, r.out);
  assert.match(r.stdout, /::warning::\[Nova\] Penny's model is gemini-2\.5-pro, but this sandbox has no GEMINI_API_KEY: the owner gets Nova's draft as she drew it/);
  assert.match(r.stdout, /^draft=null$/m);
  assert.equal(readFileSync(join(r.repo, 'agent-out/mock.html'), 'utf8'), '<p>mock</p>\n');
  assert.equal(r.read('argv'), null, 'gemini never ran');
  assert.equal(r.read('claude-argv'), null, 'claude never ran');
  assert.doesNotMatch(r.stdout, /::error::/);
});

test("a draft agent on a gemini-* model in a checkout with a .gemini folder leaves Nova's run going with her mock", { skip }, () => {
  const r = run(IRIS, { before: `${BRANCH_GEMINI}\n${DRAFT_WITH}`, call: 'draft_with penny; echo "draft=$DRAFT"' });
  assert.equal(r.status, 0, r.out);
  assert.match(r.stdout, /::warning::\[Nova\] Penny's model is gemini-2\.5-pro, but this checkout has a \.gemini folder, whose settings Gemini would put above the run's turn cap and whose MCP servers it would start: the owner gets Nova's draft as she drew it/);
  assert.match(r.stdout, /^draft=null$/m);
  assert.equal(r.read('argv'), null, 'gemini never ran');
  assert.equal(r.read('claude-argv'), null, 'claude never ran');
});

test('no run script but common.sh calls run_claude: the others go through run_agent', () => {
  const dir = join(here, '../run');
  const callers = readdirSync(dir)
    .filter((f) => f.endsWith('.sh') && f !== 'common.sh')
    .filter((f) => readFileSync(join(dir, f), 'utf8').split('\n').some((line) => /\brun_claude\b/.test(line.replace(/#.*/, ''))));
  assert.deepEqual(callers, []);
});

test('Radar and Iris keep a Gemini choice from HQ; Bolt, Patch and Rocket leave it out until the trial is done', () => {
  const dir = join(here, '../run');
  const picks = (f) => readFileSync(join(dir, f), 'utf8').split('\n').map((line) => line.replace(/#.*/, '')).filter((line) => /\bpick_model\b/.test(line));
  const why = 'see docs/gemini-trial.md: change this test with the gate once the trial is done';
  for (const f of ['radar.sh', 'iris.sh']) {
    assert.ok(picks(f).length > 0 && picks(f).every((line) => /pick_model --gemini\b/.test(line)), `${f} should call pick_model --gemini; ${why}`);
  }
  for (const f of ['bolt.sh', 'patch.sh', 'rocket.sh']) {
    assert.ok(picks(f).length > 0 && picks(f).every((line) => !/--gemini\b/.test(line)), `${f} should call pick_model without --gemini; ${why}`);
  }
});
