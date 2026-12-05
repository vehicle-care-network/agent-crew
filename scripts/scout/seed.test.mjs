// node --test scripts/scout/seed.test.mjs
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = join(dirname(fileURLToPath(import.meta.url)), 'seed.sh');
const ok = "console.log('seeded');";
const broken = "throw new Error('documentPath must be a non-empty string');";

function repo(files) {
  const root = mkdtempSync(join(tmpdir(), 'seed-'));
  for (const [path, text] of Object.entries({ '.env.local': '', ...files })) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}
const run = (root, env = {}) =>
  spawnSync('bash', [script], { cwd: root, encoding: 'utf8', env: { ...process.env, PR_NUMBER: '7', ...env } });

test('a reused PR seed that fails before the agent is written down for it, and the run goes on', () => {
  const root = repo({ 'e2e/scout/core/_seed/base.mjs': ok, 'e2e/scout/_seed/pr-7-note.mjs': broken });
  const r = run(root, { SCOUT_REUSED: 'true', SCOUT_SEED_FAILURES: join(root, 'failures.txt') });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const failures = readFileSync(join(root, 'failures.txt'), 'utf8');
  assert.match(failures, /== e2e\/scout\/_seed\/pr-7-note\.mjs/);
  assert.match(failures, /documentPath must be a non-empty string/);
});

test('a core seed that fails still ends the run, even with a failures file', () => {
  const root = repo({ 'e2e/scout/core/_seed/base.mjs': broken, 'e2e/scout/_seed/pr-7-note.mjs': ok });
  const r = run(root, { SCOUT_SEED_FAILURES: join(root, 'failures.txt') });
  assert.equal(r.status, 1);
  assert.equal(readFileSync(join(root, 'failures.txt'), 'utf8'), '');
});

test('without a failures file (the recorded run), a failing PR seed exits 1 as before', () => {
  const root = repo({ 'e2e/scout/_seed/pr-7-note.mjs': broken });
  const r = run(root);
  assert.equal(r.status, 1);
  assert.equal(existsSync(join(root, 'failures.txt')), false);
});

test('seeds that all run leave the failures file empty', () => {
  const root = repo({ 'e2e/scout/core/_seed/base.mjs': ok, 'e2e/scout/_seed/pr-7-note.mjs': ok });
  const r = run(root, { SCOUT_SEED_FAILURES: join(root, 'failures.txt') });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /seeded/);
  assert.equal(readFileSync(join(root, 'failures.txt'), 'utf8'), '');
});
