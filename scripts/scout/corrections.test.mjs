// node --test scripts/scout/corrections.test.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { candidates, cleanAsked, cleanCorrections, guard, isSeed, isSpec, measure, repoPath, settle, withResults } from './corrections.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const script = join(here, 'corrections.mjs');
const pieces = join(here, 'pieces.sh');

const OLD = `import { test, expect } from '../_support/scout';
test.describe('Hours', () => {
  test('shows the default opening time', async ({ page }) => {
    await page.goto('/hours');
    await expect(page.getByLabel('Monday opens')).toHaveValue('08:00');
    await expect(page.getByRole('heading', { name: 'Hours' })).toBeVisible();
  });
});
`;
const NEW = OLD.replace("'08:00'", "'07:30'");
const FLOW = 'Hours › shows the default opening time';
const PATH = 'e2e/scout/core/hours.spec.ts';

test('a correction that rewrites what the check asserts stands', () => {
  assert.equal(guard(OLD, NEW, FLOW), '');
});

test('a correction never deletes, skips, narrows or thins a flow', () => {
  assert.match(guard(OLD, null, FLOW), /deleted/);
  assert.match(guard(null, NEW, FLOW), /no such committed spec/);
  assert.match(guard(OLD, OLD, FLOW), /not changed/);
  assert.match(guard(OLD, NEW.replace("test('shows", "test.skip('shows"), FLOW), /0 tests where it had 1/);
  assert.match(guard(OLD, NEW.replace("async ({ page }) => {", "async ({ page }) => {\n    test.fixme();"), FLOW), /skips a test/);
  assert.match(guard(OLD, NEW.replace("test('shows", "test.only('shows"), FLOW), /\.only/);
  // The check that failed is dropped instead of rewritten.
  assert.match(guard(OLD, OLD.replace(/\n.*toHaveValue.*\n/, '\n'), FLOW), /1 check \(expect\) where it had 2/);
  // Commented out counts as gone.
  assert.match(guard(OLD, OLD.replace('    await expect(page.getByLabel', '    // await expect(page.getByLabel'), FLOW), /1 check/);
  assert.match(guard(OLD, NEW.replace('await expect(page.getByLabel', 'await expect.soft(page.getByLabel'), FLOW), /expect\.soft/);
  assert.match(guard(OLD, NEW.replace('shows the default opening time', 'shows 07:30'), FLOW), /keeps its title/);
});

test('a correction may add checks and tests', () => {
  const more = NEW.replace('  });\n});', "    await expect(page.getByText('Opens 07:30')).toBeVisible();\n  });\n  test('closes at six', async ({ page }) => {\n    await expect(page.getByLabel('Monday closes')).toHaveValue('18:00');\n  });\n});");
  assert.equal(guard(OLD, more, FLOW), '');
  assert.deepEqual(measure(more), { tests: 2, checks: 4, soft: 0, skips: 0, only: 0 });
});

test('paths are the repo\'s, and only committed specs and seeds can be corrected', () => {
  assert.equal(repoPath('core/hours.spec.ts'), PATH);
  assert.equal(repoPath('./e2e/scout/features/booking/form.spec.ts'), 'e2e/scout/features/booking/form.spec.ts');
  assert.equal(repoPath('../../etc/passwd'), '');
  assert.equal(repoPath('/abs/x.spec.ts'), '');
  assert.equal(isSpec(PATH), true);
  assert.equal(isSpec('e2e/scout/features/booking/form.spec.ts'), true);
  assert.equal(isSpec('e2e/scout/pr-12-x.spec.ts'), false);
  assert.equal(isSpec('e2e/scout/_support/scout.ts'), false);
  assert.equal(isSpec('e2e/scout/probe/up.spec.ts'), false);
  assert.equal(isSpec('e2e/scout/core/_seed/x.spec.ts'), false);
  assert.equal(isSeed('e2e/scout/core/_seed/hours.mjs'), true);
  assert.equal(isSeed('scripts/scout/seed.mjs'), false);
});

test('what the agent wrote is kept to entries the run can read', () => {
  const list = cleanCorrections([
    { flow: FLOW, file: 'core/hours.spec.ts', decision: 'intended', was: 'a', now: 'b', why: 'c', seed: 'core/_seed/hours.mjs' },
    { flow: FLOW, path: PATH, decision: 'regression' },
    { flow: 'Other › one', path: PATH, decision: 'maybe' },
    { flow: 'Orders › lists them', path: 'features/orders/list.spec.ts', decision: 'cant-tell', now: 'never kept', why: 'the task does not say' },
    'nonsense',
  ]);
  assert.deepEqual(list, [
    { flow: FLOW, path: PATH, decision: 'intended', was: 'a', now: 'b', why: 'c', seed: 'e2e/scout/core/_seed/hours.mjs' },
    { flow: 'Orders › lists them', path: 'e2e/scout/features/orders/list.spec.ts', decision: 'cant-tell', was: '', now: '', why: 'the task does not say' },
  ]);
  assert.deepEqual(cleanCorrections({ not: 'a list' }), []);
});

test("HQ's marked flows are read from JSON, and anything else is none", () => {
  assert.deepEqual(cleanAsked(JSON.stringify([{ flow: FLOW, by: 'kay@example.com', note: 'New default', file: 'core/hours.spec.ts' }, { flow: FLOW }, { note: 'no flow' }])), [{ flow: FLOW, by: 'kay@example.com', note: 'New default', path: PATH }]);
  assert.deepEqual(cleanAsked('{not json'), []);
  assert.deepEqual(cleanAsked(''), []);
});

const files = (tree) => (path) => (path in tree ? tree[path] : null);

test('settle keeps a correction that passes the check and puts back one that does not', () => {
  const base = { [PATH]: OLD, 'e2e/scout/features/orders/list.spec.ts': OLD, 'e2e/scout/core/_seed/hours.mjs': 'seed' };
  const now = { [PATH]: NEW, 'e2e/scout/features/orders/list.spec.ts': OLD.replace(/\n.*toHaveValue.*\n/, '\n'), 'e2e/scout/core/_seed/hours.mjs': 'seed, with 07:30' };
  const corrections = cleanCorrections([
    { flow: FLOW, path: PATH, decision: 'intended', was: '08:00', now: '07:30', why: 'the task', seed: 'e2e/scout/core/_seed/hours.mjs' },
    { flow: FLOW.replace('Hours', 'Orders'), path: 'e2e/scout/features/orders/list.spec.ts', decision: 'intended', was: 'x', now: 'y', why: 'z' },
  ]);
  const out = settle({ corrections, asked: [{ flow: FLOW, by: 'kay@example.com', note: 'New default' }], read: files(now), readBase: files(base) });
  assert.deepEqual(out.keep, [PATH, 'e2e/scout/core/_seed/hours.mjs']);
  assert.deepEqual(out.putBack, ['e2e/scout/features/orders/list.spec.ts']);
  assert.equal(out.corrections[0].by, 'kay@example.com');
  assert.equal(out.corrections[0].note, 'New default');
  assert.equal(out.corrections[0].refused, undefined);
  assert.equal(out.corrections[1].by, 'scout');
  assert.match(out.corrections[1].refused, /check/);
});

test('a flow judged a regression keeps its spec as it was, whatever the agent did to it', () => {
  const out = settle({ corrections: cleanCorrections([{ flow: FLOW, path: PATH, decision: 'regression', why: 'the PR broke the form' }]), read: files({ [PATH]: NEW }), readBase: files({ [PATH]: OLD }) });
  assert.deepEqual(out.keep, []);
  assert.deepEqual(out.putBack, [PATH]);
});

test('a correction outside the committed suites is refused', () => {
  const out = settle({ corrections: cleanCorrections([{ flow: FLOW, path: 'e2e/scout/_support/scout.ts', decision: 'intended' }]), read: files({ 'e2e/scout/_support/scout.ts': 'b' }), readBase: files({ 'e2e/scout/_support/scout.ts': 'a' }) });
  assert.match(out.corrections[0].refused, /not a committed flow's spec/);
  assert.deepEqual(out.keep, []);
});

test('only failed committed flows the PR does not edit, and nobody judged, wait for a decision', () => {
  const tests = [
    { title: FLOW, file: 'core/hours.spec.ts', status: 'failed', error: 'expected 08:00' },
    { title: 'Smoke › loads', file: 'core/smoke.spec.ts', status: 'passed' },
    { title: 'Orders › lists them', file: 'features/orders/list.spec.ts', status: 'timedOut', error: 'Test timeout' },
    { title: 'Mine › new flow', file: 'pr-12-mine.spec.ts', status: 'failed' },
    { title: 'Booking › edited here', file: 'core/booking.spec.ts', status: 'failed', inPr: true },
    { title: 'Prices › judged', file: 'core/prices.spec.ts', status: 'failed' },
  ];
  assert.deepEqual(candidates(tests, [{ flow: 'Prices › judged' }]), [
    { flow: FLOW, path: PATH, error: 'expected 08:00' },
    { flow: 'Orders › lists them', path: 'e2e/scout/features/orders/list.spec.ts', error: 'Test timeout' },
  ]);
});

test('a correction is passed only when its flow ran and passed everywhere it ran', () => {
  const c = [{ flow: FLOW }, { flow: 'Orders › lists them' }, { flow: 'Never ran' }];
  const tests = [{ title: FLOW, status: 'passed' }, { title: 'Orders › lists them', status: 'passed' }, { title: 'Orders › lists them', status: 'failed' }];
  assert.deepEqual(withResults(c, tests).map((x) => x.passed), [true, false, false]);
});

function repo(tree) {
  const root = mkdtempSync(join(tmpdir(), 'corrections-'));
  for (const [path, text] of Object.entries(tree)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}
const read = (root, path) => readFileSync(join(root, path), 'utf8');
const cli = (root, args, env = {}) => execFileSync('node', [script, ...args], { cwd: root, encoding: 'utf8', env: { ...process.env, SCOUT_OUT: 'scout-out', SCOUT_ADJUST: '', SCOUT_INTENDED: '', ...env } });

test('the run: a declared correction stays, an undeclared edit and a thinned spec go back, and pieces.sh honours the list', () => {
  const root = repo({
    [PATH]: OLD,
    'e2e/scout/core/other.spec.ts': OLD,
    'e2e/scout/features/orders/list.spec.ts': OLD,
    'e2e/scout/features/orders/quiet.spec.ts': OLD,
    '.github/agents/crew.json': '{}',
  });
  const base = join(mkdtempSync(join(tmpdir(), 'base-')), 'suites');
  const snap = join(mkdtempSync(join(tmpdir(), 'snap-')), 'pieces');
  try {
    assert.equal(cli(root, ['asked'], { SCOUT_INTENDED: JSON.stringify([{ flow: FLOW, by: 'kay@example.com', note: 'New default' }]) }).trim(), '1');
    cli(root, ['snapshot', base]);
    execFileSync('bash', [pieces, 'snapshot', snap], { cwd: root });
    // The agent: corrects one core flow, edits another core spec and a kept flow without saying so, and thins a kept flow it calls a correction.
    writeFileSync(join(root, PATH), NEW);
    writeFileSync(join(root, 'e2e/scout/core/other.spec.ts'), NEW);
    writeFileSync(join(root, 'e2e/scout/features/orders/quiet.spec.ts'), NEW);
    writeFileSync(join(root, 'e2e/scout/features/orders/list.spec.ts'), OLD.replace(/\n.*toHaveValue.*\n/, '\n'));
    writeFileSync(
      join(root, 'scout-out/corrections.json'),
      JSON.stringify([
        { flow: FLOW, path: PATH, decision: 'intended', was: 'Expected 08:00', now: 'Expects 07:30', why: 'The task changes the default' },
        { flow: 'Hours › shows the default opening time (orders)', path: 'e2e/scout/features/orders/list.spec.ts', decision: 'intended', was: 'x', now: 'y', why: 'z' },
      ]),
    );
    const said = cli(root, ['settle', base]);
    assert.match(said, /Correction refused/);
    assert.match(said, /Put back e2e\/scout\/features\/orders\/quiet\.spec\.ts: changed with no correction declared/);
    assert.equal(read(root, 'scout-out/corrections.keep'), `${PATH}\n`);
    const checked = JSON.parse(read(root, 'scout-out/corrections.checked.json')).corrections;
    assert.equal(checked[0].by, 'kay@example.com');
    assert.equal(checked[0].refused, undefined);
    assert.ok(checked[1].refused);
    assert.equal(read(root, 'e2e/scout/features/orders/list.spec.ts'), OLD);
    assert.equal(read(root, 'e2e/scout/features/orders/quiet.spec.ts'), OLD);
    // pieces.sh puts back the core spec nobody declared and leaves the corrected one.
    const back = execFileSync('bash', [pieces, 'restore', snap], { cwd: root, encoding: 'utf8', env: { ...process.env, SCOUT_MODE: 'pr', SCOUT_ADJUST: '', SCOUT_ONLY: '', SCOUT_KEEP: 'scout-out/corrections.keep' } });
    assert.deepEqual(back.trim().split('\n'), ['e2e/scout/core/other.spec.ts']);
    assert.equal(read(root, PATH), NEW);
    assert.equal(read(root, 'e2e/scout/core/other.spec.ts'), OLD);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(dirname(base), { recursive: true, force: true });
    rmSync(dirname(snap), { recursive: true, force: true });
  }
});

test('the run: a second pass adds to the first, and a flow nobody decided is said to be undecided', () => {
  const root = repo({ [PATH]: OLD, 'e2e/scout/core/orders.spec.ts': OLD });
  const base = join(mkdtempSync(join(tmpdir(), 'base-')), 'suites');
  try {
    cli(root, ['snapshot', base]);
    writeFileSync(join(root, PATH), NEW);
    writeFileSync(join(root, 'scout-out/corrections.json'), JSON.stringify([{ flow: FLOW, path: PATH, decision: 'intended', was: 'a', now: 'b', why: 'c' }]));
    cli(root, ['settle', base]);
    // The recorded run: one committed flow failed that nobody judged.
    const result = (title, file, status) => ({ file, title, tests: [{ projectName: 'desktop', status: status === 'passed' ? 'expected' : 'unexpected', results: [{ status, duration: 1000, attachments: [], ...(status === 'passed' ? {} : { error: { message: 'Error: expect(received).toBe(expected)' } }) }] }] });
    writeFileSync(join(root, 'scout-out/results.json'), JSON.stringify({ suites: [{ title: 'core/hours.spec.ts', specs: [result(FLOW, 'core/hours.spec.ts', 'passed')] }, { title: 'core/orders.spec.ts', specs: [result('Orders › lists them', 'core/orders.spec.ts', 'failed')] }] }));
    assert.equal(cli(root, ['candidates']).trim(), '1');
    assert.equal(JSON.parse(read(root, 'scout-out/triage.json'))[0].path, 'e2e/scout/core/orders.spec.ts');
    // The second pass overwrites the file with nothing about either flow.
    writeFileSync(join(root, 'scout-out/corrections.json'), '[]');
    cli(root, ['settle', base]);
    const checked = JSON.parse(read(root, 'scout-out/corrections.checked.json')).corrections;
    assert.deepEqual(checked.map((c) => [c.flow, c.decision]), [[FLOW, 'intended'], ['Orders › lists them', 'cant-tell']]);
    assert.equal(read(root, 'scout-out/corrections.keep'), `${PATH}\n`);
    assert.equal(read(root, PATH), NEW);
    // Nothing waits a second time.
    assert.equal(cli(root, ['candidates']).trim(), '0');
    assert.equal(existsSync(join(root, 'scout-out/triage.json')), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(dirname(base), { recursive: true, force: true });
  }
});

test("the run: a person's own adjustment of a kept flow is left as they asked", () => {
  const root = repo({ 'e2e/scout/features/orders/list.spec.ts': OLD });
  const base = join(mkdtempSync(join(tmpdir(), 'base-')), 'suites');
  try {
    cli(root, ['snapshot', base]);
    writeFileSync(join(root, 'e2e/scout/features/orders/list.spec.ts'), NEW);
    cli(root, ['settle', base], { SCOUT_ADJUST: 'Check the 07:30 default' });
    assert.equal(read(root, 'e2e/scout/features/orders/list.spec.ts'), NEW);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(dirname(base), { recursive: true, force: true });
  }
});
