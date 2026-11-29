import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const script = new URL('./hq.mjs', import.meta.url).pathname;
const crewTable = JSON.parse(readFileSync(new URL('../run/models.default.json', import.meta.url), 'utf8'));

// Runs `hq.mjs model <agent> --default` without HQ, from a repo whose .github/agents/models.default.json
// holds `repoTable` (no file when undefined; written as-is when a string).
function pick(agent, { repoTable, env = {}, args = ['--default'] } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'hq-model-'));
  if (repoTable !== undefined) {
    mkdirSync(join(root, '.github/agents'), { recursive: true });
    const body = typeof repoTable === 'string' ? repoTable : JSON.stringify(repoTable);
    writeFileSync(join(root, '.github/agents/models.default.json'), body);
  }
  const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'AGENT_HQ_URL' && !k.startsWith('AGENT_MODEL_')));
  const run = spawnSync('node', [script, 'model', agent, ...args], { cwd: root, env: { ...clean, ...env }, encoding: 'utf8' });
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

test("a task key (radar:diagnose) falls back to the plain agent's table", () => {
  assert.deepEqual(pick('radar:diagnose'), { status: 0, out: crewTable.radar, err: '' });
  assert.equal(pick('radar:diagnose', { repoTable: { radar: 'claude-haiku-5-5' } }).out, 'claude-haiku-5-5');
});

test("a task key reads the plain agent's AGENT_MODEL_<AGENT>", () => {
  assert.equal(pick('radar:diagnose', { env: { AGENT_MODEL_RADAR: 'claude-fable-5-2' } }).out, 'claude-fable-5-2');
});

test('effort prints nothing without HQ', () => {
  const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'AGENT_HQ_URL'));
  const run = spawnSync('node', [script, 'effort', 'radar:diagnose'], { env: clean, encoding: 'utf8' });
  assert.deepEqual({ status: run.status, out: run.stdout }, { status: 0, out: '' });
});

// A stand-in HQ (and GitHub OIDC endpoint) answering /api/agents/config with `answer(agent)`.
async function withHq(answer, fn) {
  const asked = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      res.setHeader('Content-Type', 'application/json');
      if (req.url.startsWith('/oidc')) return res.end(JSON.stringify({ value: 'token' }));
      const { agent } = JSON.parse(body);
      asked.push(agent);
      const got = answer(agent);
      res.statusCode = got ? 200 : 500;
      res.end(JSON.stringify(got ?? {}));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const run = (...args) =>
    new Promise((resolve) => {
      const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('AGENT_MODEL_')));
      const env = { ...clean, AGENT_HQ_URL: base, ACTIONS_ID_TOKEN_REQUEST_URL: `${base}/oidc?x=1`, ACTIONS_ID_TOKEN_REQUEST_TOKEN: 't' };
      const child = spawn('node', [script, ...args], { cwd: mkdtempSync(join(tmpdir(), 'hq-model-')), env });
      let out = '';
      let err = '';
      child.stdout.on('data', (c) => (out += c));
      child.stderr.on('data', (c) => (err += c));
      child.on('close', (status) => resolve({ status, out, err }));
    });
  try {
    await fn(run, asked);
  } finally {
    server.close();
  }
}

test("asks HQ by the task key and prints its model and effort", async () => {
  const hq = { radar: { model: 'claude-sonnet-5-5', effort: '' }, 'radar:diagnose': { model: 'claude-opus-5-5', effort: 'high' } };
  await withHq((agent) => hq[agent], async (run, asked) => {
    const model = await run('model', 'radar:diagnose', '--default');
    assert.equal(model.out, 'claude-opus-5-5');
    assert.match(model.err, /Model from Agent HQ for radar:diagnose: claude-opus-5-5/);
    assert.equal((await run('effort', 'radar:diagnose')).out, 'high');
    assert.equal((await run('model', 'radar', '--default')).out, 'claude-sonnet-5-5');
    assert.equal((await run('effort', 'radar')).out, '');
    assert.deepEqual(asked, ['radar:diagnose', 'radar:diagnose', 'radar', 'radar']);
  });
});

test("ignores an effort HQ sends that isn't a level, and survives HQ failing", async () => {
  await withHq((agent) => (agent === 'radar:triage' ? { model: 'claude-sonnet-5-5', effort: 'extreme' } : null), async (run) => {
    assert.deepEqual(await run('effort', 'radar:triage'), { status: 0, out: '', err: '[AgentHq] Effort from Agent HQ for radar:triage: none saved\n' });
    const model = await run('model', 'radar:diagnose', '--default');
    assert.equal(model.status, 0);
    assert.equal(model.out, crewTable.radar);
    assert.match(model.err, /none saved/);
  });
});
