// node --test scripts/scout/regression-ideas.test.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const script = new URL('./regression-ideas.mjs', import.meta.url).pathname;

const spec = (file, title, status, message = '') => ({
  file,
  title,
  tests: [{ projectName: 'chromium', results: [{ status, duration: 1000, attachments: [], ...(message ? { error: { message } } : {}) }] }],
});

/** Runs the script on a scout-out holding Playwright's results (one suite per spec file) and bugs.json. */
function ideasFor(specs, bugs) {
  const out = mkdtempSync(join(tmpdir(), 'regression-ideas-'));
  try {
    const suites = specs.map((s) => ({ title: s.file, file: s.file, specs: [{ title: s.title, file: s.file, tests: s.tests }], suites: [] }));
    writeFileSync(join(out, 'results.json'), JSON.stringify({ suites }));
    if (bugs) writeFileSync(join(out, 'bugs.json'), JSON.stringify(bugs));
    const env = { ...process.env, SCOUT_OUT: out, GITHUB_SERVER_URL: 'https://github.com', GITHUB_REPOSITORY: 'o/r', GITHUB_RUN_ID: '1' };
    return JSON.parse(execFileSync(process.execPath, [script], { env, encoding: 'utf8' }));
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}

test('only a committed spec that failed becomes an idea; a spec Scout wrote for the run does not', () => {
  const ideas = ideasFor([
    spec('core/booking.spec.ts', 'Book an appointment › confirms the slot', 'failed', 'Error: expect(locator).toBeVisible() failed'),
    spec('regression/booking-details.spec.ts', 'Book an appointment › scheduling page reaches the vehicle details step', 'failed', 'Error: timeout'),
    spec('pr-12-dates.spec.ts', 'Dates › picks tomorrow', 'failed', 'Error: timeout'),
    spec('features/orders/edit.spec.ts', 'Orders › edits a line', 'passed'),
  ]);
  assert.deepEqual(ideas.map((i) => i.title), ['Regression: Book an appointment › confirms the slot']);
  assert.deepEqual(ideas[0].evidence, [{ path: 'e2e/scout/core/booking.spec.ts', note: 'committed spec for Book an appointment › confirms the slot' }]);
  assert.match(ideas[0].why, /e2e\/scout\/core\/booking\.spec\.ts/);
});

test('a bug whose flow matches a committed spec names it, and that failure is not filed twice', () => {
  const ideas = ideasFor(
    [spec('features/orders/edit.spec.ts', 'Orders › edits a line', 'failed', 'Error: boom')],
    [{ flow: 'edits a line', title: 'Editing a line keeps the old price', severity: 'major', steps: ['Open /orders'] }],
  );
  assert.equal(ideas.length, 1);
  assert.equal(ideas[0].title, 'Regression: Editing a line keeps the old price');
  assert.equal(ideas[0].confidence, 'high');
  assert.deepEqual(ideas[0].evidence.map((e) => e.path), ['e2e/scout/features/orders/edit.spec.ts']);
  assert.doesNotMatch(ideas[0].suggestion, /No committed spec/);
});

test('a bug whose flow no committed spec has is filed as uncovered, with the scratch spec it came from', () => {
  const flow = 'Book an appointment › scheduling page reaches the vehicle details step';
  const ideas = ideasFor(
    [spec('core/booking.spec.ts', 'Book an appointment › confirms the slot', 'failed', 'Error: boom'), spec('regression/booking-details.spec.ts', flow, 'failed', 'Error: timeout')],
    [
      { flow, title: 'Scheduling never reaches vehicle details', severity: 'critical', steps: ['Open /book'] },
      { flow: 'Something Scout made up', title: 'Made-up flow', steps: [] },
    ],
  );
  assert.deepEqual(ideas.map((i) => i.title), ['Uncovered bug: Scheduling never reaches vehicle details', 'Uncovered bug: Made-up flow', 'Regression: Book an appointment › confirms the slot']);
  const [scratch, unknown] = ideas;
  assert.match(scratch.why, /No committed spec covers it/);
  assert.match(scratch.suggestion, /No committed spec covers this flow/);
  assert.match(scratch.suggestion, /e2e\/scout\/regression\/booking-details\.spec\.ts/);
  assert.equal(scratch.confidence, 'medium');
  assert.deepEqual(scratch.evidence.map((e) => e.path), ['e2e/scout/regression/booking-details.spec.ts']);
  assert.match(unknown.suggestion, /no test by that title/);
  assert.deepEqual(unknown.evidence, []);
});
