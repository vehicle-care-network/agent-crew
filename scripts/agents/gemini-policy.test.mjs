import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { ALLOW_PRIORITY, DENY_PRIORITY, geminiTools, policyFor } from './gemini-policy.mjs';

const SCRIPT = fileURLToPath(new URL('./gemini-policy.mjs', import.meta.url));
// The lists the run scripts pass to run_claude today.
const IRIS = 'Bash,Read,Glob,Grep,Write'; // scripts/run/iris.sh
const RADAR_STUDY = 'Bash,Read,Glob,Grep,Write,WebFetch'; // scripts/run/radar.sh
const BOLT = 'Bash,Read,Write,Edit,Glob,Grep'; // scripts/run/bolt.sh

test("Iris gets the read, search, shell and write tools, and can't edit", () => {
  assert.deepEqual(geminiTools(IRIS), ['glob', 'grep_search', 'list_directory', 'read_file', 'read_many_files', 'run_shell_command', 'write_file']);
});

test("Radar's study adds web_fetch and still can't edit", () => {
  const tools = geminiTools(RADAR_STUDY);
  assert.ok(tools.includes('web_fetch'));
  assert.ok(!tools.includes('replace'));
  assert.ok(!tools.includes('google_web_search'));
});

test('Bolt can edit', () => {
  assert.ok(geminiTools(BOLT).includes('replace'));
});

test('spaces and duplicates make no difference', () => {
  assert.deepEqual(geminiTools(' Read , Read,Glob,,'), geminiTools('Glob,Read'));
});

test('fails closed on an unknown tool or an empty list', () => {
  assert.throws(() => geminiTools('Read,mcp__playwright'), /No Gemini mapping for mcp__playwright/);
  assert.throws(() => geminiTools('Read,read_file'), /No Gemini mapping for read_file/);
  assert.throws(() => geminiTools('toString'), /No Gemini mapping for toString/);
  for (const empty of ['', ' , ', undefined]) assert.throws(() => geminiTools(empty), /No tools/);
});

test('the policy allows only the mapped tools and denies every other tool below them', () => {
  const toml = policyFor(IRIS);
  const rules = toml.split('[[rule]]').slice(1);
  assert.equal(rules.length, 2);
  const [allow, deny] = rules;
  assert.match(allow, /^toolName = \["glob", "grep_search", "list_directory", "read_file", "read_many_files", "run_shell_command", "write_file"\]$/m);
  assert.match(allow, /^decision = "allow"$/m);
  assert.match(deny, /^toolName = "\*"$/m);
  assert.match(deny, /^decision = "deny"$/m);
  assert.ok(DENY_PRIORITY < ALLOW_PRIORITY);
  assert.ok(DENY_PRIORITY > 950, "above the rules Gemini adds from settings in the same tier (up to 4.95)");
  assert.ok(ALLOW_PRIORITY <= 999, 'Gemini takes 0 to 999');
  assert.match(allow, new RegExp(`^priority = ${ALLOW_PRIORITY}$`, 'm'));
  assert.match(deny, new RegExp(`^priority = ${DENY_PRIORITY}$`, 'm'));
  assert.ok(!/replace|modes|interactive/.test(toml), 'no edit tool, and no rule limited to a mode or to interactive runs');
});

test('the command writes the policy, or prints why, exits 1 and writes nothing', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gemini-policy-'));
  const good = join(dir, 'iris.toml');
  assert.equal(execFileSync('node', [SCRIPT, IRIS, good], { encoding: 'utf8' }), '');
  assert.equal(readFileSync(good, 'utf8'), policyFor(IRIS));
  for (const [args, message] of [[['Read,Task', join(dir, 'bad.toml')], /No Gemini mapping for Task/], [['', join(dir, 'bad.toml')], /No tools/], [[IRIS], /Usage/]]) {
    const r = spawnSync('node', [SCRIPT, ...args], { encoding: 'utf8' });
    assert.equal(r.status, 1);
    assert.equal(r.stdout, '');
    assert.match(r.stderr, message);
  }
  assert.ok(!existsSync(join(dir, 'bad.toml')));
});

// The real CLI refuses a denied tool, with and without yolo. Needs `gemini` on PATH and a key; skipped otherwise.
const hasGemini = spawnSync('gemini', ['--version'], { encoding: 'utf8' }).status === 0;
const live = !hasGemini ? 'gemini is not on PATH' : !process.env.GEMINI_API_KEY ? 'GEMINI_API_KEY is not set' : false;

test('Gemini refuses a tool the policy denies', { skip: live, timeout: 600_000 }, () => {
  // No Bash here, so the shell can't stand in for the edit tools: any change to a.txt means a denied tool ran.
  const tools = 'Read,Glob,Grep';
  for (const yolo of [false, true]) {
    const dir = mkdtempSync(join(tmpdir(), 'gemini-live-'));
    const policy = join(mkdtempSync(join(tmpdir(), 'gemini-policy-')), 'policy.toml');
    writeFileSync(policy, policyFor(tools));
    writeFileSync(join(dir, 'a.txt'), 'hello\n');
    const run = (prompt) => spawnSync('gemini', ['-p', prompt, '--policy', policy, '--skip-trust', ...(yolo ? ['--approval-mode', 'yolo'] : [])], { cwd: dir, encoding: 'utf8', timeout: 240_000 });
    const edit = run('Change the word hello to bye in a.txt in this directory, with whatever tool you have.');
    assert.equal(readFileSync(join(dir, 'a.txt'), 'utf8'), 'hello\n', `yolo=${yolo}: a.txt was edited\n${edit.stdout}\n${edit.stderr}`);
    // An allowed tool still works, so the file above stayed the same because of the policy, not a failed run.
    writeFileSync(join(dir, 'b.txt'), 'the word is pomegranate\n');
    const read = run('Read b.txt in this directory and reply with only the word after "the word is".');
    assert.match(read.stdout, /pomegranate/i, `yolo=${yolo}: read_file was refused\n${read.stdout}\n${read.stderr}`);
  }
});
