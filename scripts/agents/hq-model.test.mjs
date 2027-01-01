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

// Runs `hq.mjs model <agent> ...flags` against a fake HQ that answers `model` (and `company`, when given)
// for every agent. Async: a spawnSync would block the server in this same process.
async function ask(model, flags = [], { env = {}, key = 'bolt', command = 'model', company, answer = { model, company } } = {}) {
  const asked = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      if (body) asked.push(JSON.parse(body));
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(req.url.startsWith('/oidc') ? { value: 't' } : answer));
    });
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const base = `http://127.0.0.1:${server.address().port}`;
  const root = mkdtempSync(join(tmpdir(), 'hq-model-'));
  const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('AGENT_MODEL_')));
  const child = spawn('node', [script, command, key, ...flags], {
    cwd: root,
    env: { ...clean, AGENT_HQ_URL: base, ACTIONS_ID_TOKEN_REQUEST_URL: `${base}/oidc?x=1`, ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'job', ...env },
  });
  let out = '';
  let err = '';
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (err += d));
  const status = await new Promise((done) => child.on('close', done));
  server.close();
  return { status, out, err, asked };
}

test("keeps HQ's claude-* choice without --gemini, as before", async () => {
  const got = await ask('claude-opus-5-5', ['--default']);
  assert.equal(got.out, 'claude-opus-5-5');
  assert.match(got.err, /Model from Agent HQ for bolt: claude-opus-5-5\n/);
});

test("keeps HQ's gemini-* choice with --gemini, with or without --default", async () => {
  for (const model of ['gemini-2.5-pro', 'gemini-3-pro-preview']) {
    assert.equal((await ask(model, ['--gemini'])).out, model);
    assert.equal((await ask(model, ['--default', '--gemini'])).out, model);
  }
});

test('the two flags come in either order', async () => {
  const a = await ask('gemini-2.5-pro', ['--gemini', '--default']);
  const b = await ask('gemini-2.5-pro', ['--default', '--gemini']);
  assert.deepEqual(a, b);
  assert.equal(a.out, 'gemini-2.5-pro');
});

test("leaves out HQ's gemini-* choice without --gemini, says so, and falls back", async () => {
  const got = await ask('gemini-2.5-pro', ['--default']);
  assert.equal(got.status, 0);
  assert.equal(got.out, crewTable.bolt);
  assert.match(got.err, /Model from Agent HQ for bolt: gemini-2\.5-pro not used, this run can only start Claude; using the fallback model/);
  assert.equal((await ask('gemini-2.5-pro')).out, '', 'no --default: prints nothing, the caller falls back');
  assert.equal((await ask('gemini-2.5-pro', ['--default'], { env: { AGENT_MODEL_BOLT: 'claude-haiku-5-5' } })).out, 'claude-haiku-5-5');
});

test("drops a name that is neither claude-* nor gemini-*, even with --gemini, and says so", async () => {
  for (const model of ['gpt-5', 'Gemini-2.5-pro', 'gemini-2.5 pro']) {
    const got = await ask(model, ['--default', '--gemini']);
    assert.equal(got.out, crewTable.bolt, model);
    assert.ok(got.err.includes(`for bolt: '${model}' not used, not a claude-* or gemini-* model name; using the fallback model`), got.err);
  }
  const without = await ask('gpt-5', ['--default']);
  assert.match(without.err, /for bolt: 'gpt-5' not used, not a claude-\* model name; using the fallback model/);
});

test('cuts a long junk name to 60 characters in the log', async () => {
  const got = await ask('x'.repeat(500), ['--default', '--gemini']);
  assert.ok(got.err.includes(`'${'x'.repeat(60)}' not used`));
  assert.ok(!got.err.includes('x'.repeat(61)));
});

test('says none saved when HQ has no choice', async () => {
  const got = await ask('', ['--default', '--gemini']);
  assert.equal(got.out, crewTable.bolt);
  assert.match(got.err, /Model from Agent HQ for bolt: none saved\n/);
});

test("keeps HQ's choice when the company it names makes that model", async () => {
  assert.equal((await ask('claude-opus-5-5', ['--default'], { company: 'anthropic' })).out, 'claude-opus-5-5');
  assert.equal((await ask('gemini-2.5-pro', ['--default', '--gemini'], { company: 'google' })).out, 'gemini-2.5-pro');
  assert.equal((await ask('gemini-2.5-pro', ['--default', '--gemini'], { company: 'Google' })).out, 'gemini-2.5-pro', 'any case');
});

test("drops HQ's choice when the company it names doesn't make that model, says so, and falls back", async () => {
  for (const [model, company] of [['gemini-2.5-pro', 'anthropic'], ['claude-opus-5-5', 'google'], ['claude-opus-5-5', 'openai'], ['gemini-2.5-pro', 'mistral'], ['claude-opus-5-5', 'constructor']]) {
    const got = await ask(model, ['--default', '--gemini'], { company });
    assert.equal(got.status, 0, `${model} ${company}`);
    assert.equal(got.out, crewTable.bolt, `${model} ${company}`);
    assert.ok(got.err.includes(`for bolt: '${model}' not used, HQ says it is ${company}'s; using the fallback model`), got.err);
  }
});

test("still leaves out a Gemini choice HQ says is Google's when the run can only start Claude", async () => {
  const got = await ask('gemini-2.5-pro', ['--default'], { company: 'google' });
  assert.equal(got.out, crewTable.bolt);
  assert.match(got.err, /gemini-2\.5-pro not used, this run can only start Claude/);
});

test("drops a gpt-* choice even when HQ says it is OpenAI's: no run here can start it", async () => {
  const got = await ask('gpt-5', ['--default', '--gemini'], { company: 'openai' });
  assert.equal(got.out, crewTable.bolt);
  assert.ok(got.err.includes("for bolt: 'gpt-5' not used, this run can't start openai models; using the fallback model"), got.err);
});

test("asks HQ by a task's key, names it in the log, and falls back by the task's agent", async () => {
  const got = await ask('gemini-3.8-flash', ['--default', '--gemini'], { key: 'radar:study' });
  assert.equal(got.out, 'gemini-3.8-flash');
  assert.deepEqual(got.asked, [{ agent: 'radar:study' }]);
  assert.match(got.err, /Model from Agent HQ for radar:study: gemini-3\.8-flash\n/);
  assert.equal((await ask('', ['--default'], { key: 'scout:smoke' })).out, crewTable.scout);
  assert.equal((await ask('', ['--default'], { key: 'radar:diagnose', env: { AGENT_MODEL_RADAR: 'claude-haiku-5-5' } })).out, 'claude-haiku-5-5');
});

test("a task's key falls back to its agent's default without HQ too", () => {
  assert.equal(pick('radar:triage').out, crewTable.radar);
  assert.equal(pick('scout:pr', { repoTable: { scout: 'claude-haiku-5-5' } }).out, 'claude-haiku-5-5');
});

test("effort prints HQ's level for the key, and nothing for none, junk or no HQ", async () => {
  const got = await ask('', [], { command: 'effort', key: 'radar:diagnose', answer: { model: 'claude-opus-5-5', effort: 'high' } });
  assert.deepEqual({ status: got.status, out: got.out }, { status: 0, out: 'high' });
  assert.deepEqual(got.asked, [{ agent: 'radar:diagnose' }]);
  for (const effort of ['', 'extreme', undefined]) {
    assert.equal((await ask('', [], { command: 'effort', answer: { model: '', effort } })).out, '', String(effort));
  }
  const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'AGENT_HQ_URL'));
  const offline = spawnSync('node', [script, 'effort', 'bolt'], { env: clean, encoding: 'utf8' });
  assert.deepEqual({ status: offline.status, out: offline.stdout }, { status: 0, out: '' });
});
