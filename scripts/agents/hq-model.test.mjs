import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const script = new URL('./hq.mjs', import.meta.url).pathname;
const crewTable = JSON.parse(readFileSync(new URL('../run/models.default.json', import.meta.url), 'utf8'));

// Runs `hq.mjs model <agent> --default` without HQ, from a repo whose .github/agents/models.default.json
// holds `repoTable` (no file when undefined; written as-is when a string).
function pick(agent, { repoTable, env = {} } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'hq-model-'));
  if (repoTable !== undefined) {
    mkdirSync(join(root, '.github/agents'), { recursive: true });
    const body = typeof repoTable === 'string' ? repoTable : JSON.stringify(repoTable);
    writeFileSync(join(root, '.github/agents/models.default.json'), body);
  }
  const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'AGENT_HQ_URL' && !k.startsWith('AGENT_MODEL_')));
  const run = spawnSync('node', [script, 'model', agent, '--default'], { cwd: root, env: { ...clean, ...env }, encoding: 'utf8' });
  return { status: run.status, out: run.stdout, err: run.stderr };
}

test("uses the crew's table when the repo has none", () => {
  assert.deepEqual(pick('radar'), { status: 0, out: crewTable.radar, err: '' });
});

test("uses the repo's table before the crew's", () => {
  assert.equal(pick('bolt', { repoTable: { bolt: 'claude-haiku-5-5' } }).out, 'claude-haiku-5-5');
});

test("falls back to the crew's table for an agent the repo's table leaves out", () => {
  assert.equal(pick('scout', { repoTable: { bolt: 'claude-haiku-5-5' } }).out, crewTable.scout);
});

test("AGENT_MODEL_<AGENT> still wins over the repo's table", () => {
  const got = pick('bolt', { repoTable: { bolt: 'claude-haiku-5-5' }, env: { AGENT_MODEL_BOLT: 'claude-fable-5-2' } });
  assert.equal(got.out, 'claude-fable-5-2');
});

test('fails for an agent missing from every table', () => {
  const got = pick('nobody', { repoTable: { bolt: 'claude-haiku-5-5' } });
  assert.equal(got.status, 1);
  assert.equal(got.out, '');
  assert.match(got.err, /No default model for nobody/);
});

test("fails on a repo table that isn't valid JSON, naming it", () => {
  const got = pick('bolt', { repoTable: '{ "bolt": ' });
  assert.equal(got.status, 1);
  assert.match(got.err, /\.github\/agents\/models\.default\.json is not valid JSON/);
});

test("fails on a repo table that is valid JSON but not an object, saying so", () => {
  for (const body of ['null', '["claude-haiku-5-5"]', '"claude-haiku-5-5"']) {
    const got = pick('bolt', { repoTable: body });
    assert.equal(got.status, 1, body);
    assert.match(got.err, /\.github\/agents\/models\.default\.json is not a JSON object of agent → model/, body);
  }
});
