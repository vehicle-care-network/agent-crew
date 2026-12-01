import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./impact.mjs', import.meta.url));

// Runs impact.mjs in a fresh repo folder holding `map` as its risk map (none when undefined).
function impact(map, files) {
  const dir = mkdtempSync(join(tmpdir(), 'impact-'));
  if (map !== undefined) {
    mkdirSync(join(dir, '.github/agents'), { recursive: true });
    writeFileSync(join(dir, '.github/agents/risk-map.json'), typeof map === 'string' ? map : JSON.stringify(map));
  }
  return spawnSync('node', [script, ...files], { cwd: dir, encoding: 'utf8' });
}

test('a repo with no risk map gets tier normal and says why', () => {
  const run = impact(undefined, ['app/page.tsx']);
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(JSON.parse(run.stdout), {
    tier: 'normal',
    reasons: [{ tier: 'normal', rule: 'no risk map in this repo', files: ['app/page.tsx'] }],
  });
});

test('a repo with no risk map and no changed files still gets a tier', () => {
  const run = impact(undefined, []);
  assert.equal(run.status, 0, run.stderr);
  assert.equal(JSON.parse(run.stdout).tier, 'normal');
});

test('a malformed risk map is still an error', () => {
  const run = impact('{ not json', ['app/page.tsx']);
  assert.notEqual(run.status, 0);
});

test('a risk map, when there is one, sets the tier', () => {
  const map = { tiers: { critical: { rules: [{ name: 'money', keyword: 'checkout' }] } }, default: 'normal' };
  const run = impact(map, ['app/checkout/page.tsx', 'README.md']);
  assert.equal(run.status, 0, run.stderr);
  const out = JSON.parse(run.stdout);
  assert.equal(out.tier, 'critical');
  assert.deepEqual(out.reasons.map((r) => r.rule), ['money', 'default']);
});
