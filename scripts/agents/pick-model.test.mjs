import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

// Sources common.sh as `agent` with `modelKey` (none when null), with hq.mjs swapped for a fake that logs how
// it was called and answers `model` with `model` and `effort` with `effort`; prints pick_model and pick_effort.
function picks(agent, modelKey, { model = 'claude-opus-5-5', effort = '', env = {} } = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'pick-model-')));
  cpSync(join(here, '..'), join(root, '.crew/scripts'), { recursive: true });
  const fake = join(root, 'fake-hq.mjs');
  writeFileSync(fake, `import { appendFileSync } from 'node:fs';
const [command, key, ...flags] = process.argv.slice(2);
appendFileSync(${JSON.stringify(join(root, 'calls'))}, [command, key, ...flags].join(' ') + '\\n');
process.stdout.write(command === 'model' ? ${JSON.stringify(model)} : ${JSON.stringify(effort)});
`);
  const script = `AGENT=${agent}; ${modelKey ? `MODEL_KEY=${modelKey}; ` : ''}. .crew/scripts/run/common.sh; HQ_MJS=${fake}
echo "model=$(pick_model --gemini)"; echo "effort=$(pick_effort)"`;
  const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('AGENT_MODEL_') && !k.startsWith('AGENT_EFFORT_') && k !== 'AGENT_HQ_URL'));
  const r = spawnSync('bash', ['-c', script], { cwd: root, encoding: 'utf8', env: { ...clean, GITHUB_REPOSITORY: 'someone/somewhere', GH_TOKEN: 'none', PARAMS: '{}', ...env } });
  let calls = '';
  try {
    calls = readFileSync(join(root, 'calls'), 'utf8');
  } catch {}
  return { ...r, calls: calls.trim().split('\n') };
}

test("a task's run asks HQ for its model and effort by the task's key", () => {
  const r = picks('radar', 'radar:study', { model: 'gemini-3.8-flash', effort: 'high' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^model=gemini-3\.8-flash$/m);
  assert.match(r.stdout, /^effort=high$/m);
  assert.deepEqual(r.calls, ['model radar:study --default --gemini', 'effort radar:study']);
});

test('a run with no task asks by its agent, as before', () => {
  assert.deepEqual(picks('iris', null).calls, ['model iris --default --gemini', 'effort iris']);
});

test("HQ's effort wins over AGENT_EFFORT_<AGENT>, which still applies when HQ has none", () => {
  assert.match(picks('bolt', null, { effort: 'max', env: { AGENT_EFFORT_BOLT: 'low' } }).stdout, /^effort=max$/m);
  assert.match(picks('bolt', null, { effort: '', env: { AGENT_EFFORT_BOLT: 'low' } }).stdout, /^effort=low$/m);
  assert.match(picks('bolt', null, { effort: '' }).stdout, /^effort=$/m);
});

test('Radar and Scout name the task of the run before they pick its model', () => {
  for (const [file, key] of [['radar.sh', 'MODEL_KEY="radar:$MODE"'], ['scout.sh', 'MODEL_KEY="scout:$SCOUT_MODE"']]) {
    const text = readFileSync(join(here, '../run', file), 'utf8');
    const set = text.indexOf(key);
    const first = text.search(/^\s*MODEL=\$\(pick_model/m);
    assert.ok(set > 0, `${file} sets ${key}`);
    assert.ok(first > set, `${file} sets ${key} before its first pick_model`);
  }
});
