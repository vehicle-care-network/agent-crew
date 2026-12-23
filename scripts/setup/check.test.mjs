// check.mjs run from the root of a temp repo, as a person runs it: only the lines about Gemini are asserted.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const CHECK = join(dirname(fileURLToPath(import.meta.url)), 'check.mjs');

function check(models, ...args) {
  const repo = mkdtempSync(join(tmpdir(), 'check-'));
  mkdirSync(join(repo, '.github/agents'), { recursive: true });
  if (models) writeFileSync(join(repo, '.github/agents/models.default.json'), JSON.stringify(models));
  const r = spawnSync(process.execPath, [CHECK, ...args], { cwd: repo, encoding: 'utf8' });
  return r.stdout + r.stderr;
}

test('on GitHub Actions, a gemini-* model in the repo table is a ✗ naming the agent', () => {
  const out = check({ bolt: 'gemini-2.5-pro', iris: 'claude-opus-5-5' });
  assert.match(out, /✗ \.github\/agents\/models\.default\.json sets a gemini-\* model for bolt: runs on GitHub Actions only start Claude, so that agent would fail\. Use claude-\* models there, or run on HQ's sandboxes$/m);
});

test('two gemini-* agents are named together', () => {
  const out = check({ bolt: 'gemini-2.5-pro', iris: 'gemini-2.5-flash' });
  assert.match(out, /sets a gemini-\* model for bolt, iris: .* so those agents would fail\./);
});

test('a table of claude-* models has no Gemini line', () => {
  assert.doesNotMatch(check({ bolt: 'claude-opus-5-5' }), /gemini/i);
});

test('on sandboxes, a gemini-* table is not a ✗, and the HQ list names the key, the CLI and the host', () => {
  const out = check({ bolt: 'gemini-2.5-pro' }, '--sandbox');
  assert.doesNotMatch(out, /✗ .*gemini/);
  assert.match(out, /^ {2}· for an agent on a gemini-\* model: the gemini CLI in the sandbox image, GEMINI_API_KEY in the sandbox's environment, and generativelanguage\.googleapis\.com allowed by its firewall$/m);
});
