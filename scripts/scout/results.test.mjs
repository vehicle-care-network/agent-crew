// node --test scripts/scout/results.test.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { brokenRun, coversPr, loadTests, markInPr, mergeRuns, retryGrep, scopeOf, statusOf, unreachable } from './results.mjs';

const rows = [{ file: 'core/pending-orders.spec.ts' }, { file: 'core/smoke.spec.ts' }, { file: 'pr-12-dates.spec.ts' }, { file: 'features/orders/edit.spec.ts' }];

test('a core spec the PR changes covers the PR; other core specs do not', () => {
  const marked = markInPr(rows, ['src/lib/utils.ts', 'e2e/scout/core/pending-orders.spec.ts', '']);
  assert.deepEqual(marked.map(coversPr), [true, false, true, true]);
  // Where the flow lives is unchanged: it is still a core flow, kept in the committed suite.
  assert.deepEqual(marked.map(scopeOf), ['core', 'core', 'pr', 'feature']);
});

test('matches the spec wherever the repo keeps its Scout folder, and only on whole path parts', () => {
  assert.equal(markInPr(rows, ['apps/web/tests/scout/core/smoke.spec.ts'])[1].inPr, true);
  assert.equal(markInPr(rows, ['core/smoke.spec.ts'])[1].inPr, true);
  assert.equal(markInPr(rows, ['e2e/scout/hardcore/smoke.spec.ts.bak', 'e2e/scout/xcore/smoke.spec.ts'])[1].inPr, undefined);
});

test('with no file list (a run on main), nothing is marked', () => {
  assert.deepEqual(markInPr(rows, []), rows);
  assert.deepEqual(rows.map(coversPr), [false, false, true, true]);
});

test('a flow that failed because the app was not answering is unreachable, not a failed flow', () => {
  const refused = { title: 'Shop appointments › history shows past appointments', status: 'failed', error: 'Error: page.goto: net::ERR_CONNECTION_REFUSED at http://localhost:3000/login?return_to=%2Fadmin' };
  const dropped = { title: 'Queue', status: 'failed', error: 'Error: page.goto: net::ERR_EMPTY_RESPONSE at http://localhost:3000/' };
  const real = { title: 'Prices', status: 'failed', error: 'Error: expect(locator).toBeVisible() failed' };
  const timedOut = { title: 'Invoices', status: 'timedOut', error: 'Test timeout of 90000ms exceeded.' };
  const passed = { title: 'Smoke', status: 'passed', error: '' };
  assert.deepEqual(unreachable([refused, dropped, real, timedOut, passed], 'http://localhost:3000').map((r) => r.title), [refused.title, dropped.title]);
});

test('only the app under test counts: another host or port refusing is the flow\'s own failure', () => {
  const other = { title: 'Webhook', status: 'failed', error: 'Error: page.goto: net::ERR_CONNECTION_REFUSED at http://localhost:4600/hook' };
  const longerPort = { title: 'Other app', status: 'failed', error: 'Error: page.goto: net::ERR_CONNECTION_REFUSED at http://localhost:30001/' };
  const outside = { title: 'Docs link', status: 'failed', error: 'Error: page.goto: net::ERR_CONNECTION_REFUSED at https://example.com/' };
  assert.deepEqual(unreachable([other, longerPort, outside], 'http://localhost:3000/'), []);
  // With no base URL known, any local address is taken as the app.
  assert.deepEqual(unreachable([other, outside]).map((r) => r.title), ['Webhook']);
});

test('with byConsole, a flow whose console shows the app going away after its page loaded is unreachable', () => {
  // Scout's run on SmogSupport: next dev restarted mid-flow, the page's requests were refused, and the check timed out.
  const invoicing = {
    title: 'Fleet invoicing › shop files an invoice',
    status: 'failed',
    error: 'Error: expect(locator).toBeVisible() failed',
    problems: ['console: Request to /api/invoices/wheels failed: Failed to fetch', 'console: Failed to load resource: net::ERR_CONNECTION_REFUSED'],
  };
  const fetchOnly = { title: 'Fetch', status: 'timedOut', error: 'Test timeout of 90000ms exceeded.', problems: ['console: Request to /api/prices failed: Failed to fetch'] };
  const appUrl = { title: 'Absolute', status: 'failed', error: 'x', problems: ['console: GET http://localhost:3000/api/x net::ERR_CONNECTION_RESET'] };
  const rows = [invoicing, fetchOnly, appUrl];
  assert.deepEqual(unreachable(rows, 'http://localhost:3000', { byConsole: true }).map((r) => r.title), rows.map((r) => r.title));
  // Without it (record.sh's check after a second run the app stayed up through), only a refused first page counts.
  assert.deepEqual(unreachable(rows, 'http://localhost:3000'), []);
});

// Scout's second recorded run on SmogSupport #1472: next dev went down across two flows run back to back.
const checkIn = {
  title: 'Check-in lifecycle › check-in completes',
  status: 'failed',
  error: 'Error: expect(locator).toBeVisible() failed',
  problems: ['console: Failed to load resource: net::ERR_CONNECTION_REFUSED', 'console: [NavBar] Error fetching shop data: TypeError: Failed to fetch\n    at send (AuthUtilsClient.ts:84)'],
};
const closedDay = {
  title: 'Holiday hours › shop closes a day, saves, and the closed day is still there after reload',
  status: 'failed',
  error: 'Error: expect(page).not.toHaveURL(expected) failed',
  problems: ['page error: Invalid or unexpected token'],
};

test("the check-in flow's refused same-origin fetch is the app going away", () => {
  assert.deepEqual(unreachable([checkIn], 'http://localhost:3000', { byConsole: true }).map((r) => r.title), [checkIn.title]);
  assert.deepEqual(unreachable([checkIn], 'http://localhost:3000'), []);
});

test('with cutOff, a flow whose only problem is a script cut off mid-restart is unreachable', () => {
  const endOfInput = { title: 'Queue', status: 'timedOut', error: 'Test timeout of 90000ms exceeded.', problems: ['page error: Unexpected end of input'] };
  const chunk = { title: 'Invoices', status: 'failed', error: 'x', problems: ['page error: ChunkLoadError: Loading chunk app/page failed.', 'page error: Invalid or unexpected token'] };
  const rows = [closedDay, endOfInput, chunk];
  assert.deepEqual(unreachable(rows, 'http://localhost:3000', { cutOff: true }).map((r) => r.title), rows.map((r) => r.title));
  // With the app up through the run, record.sh doesn't set cutOff: the same page error is the flow's own failure.
  assert.deepEqual(unreachable(rows, 'http://localhost:3000', { byConsole: true }), []);
});

test('with cutOff, a flow with any other problem, or none, is still a failed flow', () => {
  const alsoServerError = { title: 'Prices', status: 'failed', error: 'x', problems: ['page error: Invalid or unexpected token', 'HTTP 500: POST /api/prices'] };
  const ownError = { title: 'Totals', status: 'failed', error: 'x', problems: ['page error: TypeError: Cannot read properties of undefined'] };
  const consoleToken = { title: 'Logs', status: 'failed', error: 'x', problems: ['console: Invalid or unexpected token'] };
  const quiet = { title: 'Quiet', status: 'failed', error: 'Error: expect(locator).toBeVisible() failed' };
  const passed = { title: 'Smoke', status: 'passed', error: '', problems: ['page error: Invalid or unexpected token'] };
  assert.deepEqual(unreachable([alsoServerError, ownError, consoleToken, quiet, passed], 'http://localhost:3000', { byConsole: true, cutOff: true }), []);
});

test('with byConsole, a real failure with the app up is still a failed flow', () => {
  const real = { title: 'Prices', status: 'failed', error: 'Error: expect(page).not.toHaveURL(expected) failed', problems: ['page error: Invalid or unexpected token', 'HTTP 500: POST /api/prices'] };
  const otherHost = { title: 'Webhook', status: 'failed', error: 'x', problems: ['console: GET http://localhost:4600/hook net::ERR_CONNECTION_REFUSED'] };
  const externalFetch = { title: 'Maps', status: 'failed', error: 'x', problems: ['console: TypeError: Failed to fetch', 'console: fetch https://maps.example.com/geo failed: Failed to fetch'] };
  const passed = { title: 'Smoke', status: 'passed', error: '', problems: ['console: Failed to load resource: net::ERR_CONNECTION_REFUSED'] };
  const noConsole = { title: 'Quiet', status: 'failed', error: 'Error: expect(locator).toBeVisible() failed' };
  assert.deepEqual(unreachable([real, otherHost, externalFetch, passed, noConsole], 'http://localhost:3000', { byConsole: true }), []);
});

test('a test.fail() flow that failed as declared passes; one that passed instead fails', () => {
  assert.equal(statusOf({ status: 'expected' }, { status: 'failed' }), 'passed');
  assert.equal(statusOf({ status: 'expected' }, { status: 'timedOut' }), 'passed');
  assert.equal(statusOf({ status: 'unexpected' }, { status: 'passed' }), 'failed');
  // Everything else reads as the last attempt did.
  assert.equal(statusOf({ status: 'expected' }, { status: 'passed' }), 'passed');
  assert.equal(statusOf({ status: 'unexpected' }, { status: 'failed' }), 'failed');
  assert.equal(statusOf({ status: 'unexpected' }, { status: 'timedOut' }), 'timedOut');
  assert.equal(statusOf({ status: 'flaky' }, { status: 'passed' }), 'passed');
  assert.equal(statusOf({ status: 'skipped' }, { status: 'skipped' }), 'skipped');
  assert.equal(statusOf({ status: 'skipped' }, {}), 'skipped');
});

test('report.mjs counts an expected failure as passed and an unexpected pass as failed', () => {
  const out = mkdtempSync(join(tmpdir(), 'scout-results-'));
  const spec = (title, status, result) => ({ title, file: 'core/admin-scheduling.spec.ts', tests: [{ projectName: 'desktop', status, results: [result] }] });
  const write = (specs) => writeFileSync(join(out, 'results.json'), JSON.stringify({ suites: [{ title: 'core/admin-scheduling.spec.ts', specs }] }));
  const report = () => execFileSync(process.execPath, [fileURLToPath(new URL('./report.mjs', import.meta.url)), '--dry-run'], { env: { ...process.env, SCOUT_OUT: out, SCOUT_ONLY: '' }, encoding: 'utf8' });
  try {
    const known = spec('timers save', 'expected', { status: 'failed', duration: 2000, error: { message: 'expect(received).toBe(expected)' } });
    const smoke = spec('opens', 'expected', { status: 'passed', duration: 1000 });
    write([known, smoke]);
    assert.deepEqual(loadTests(out).map((t) => [t.status, t.error]), [['passed', ''], ['passed', '']]);
    assert.match(report(), /All 2 flows passed/);

    write([spec('timers save', 'unexpected', { status: 'passed', duration: 2000 }), smoke]);
    assert.match(loadTests(out)[0].error, /test\.fail\(\) but passed/);
    assert.match(report(), /1 of 2 flows failed/);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

const ran = { suites: [{ title: 'a.spec.ts', specs: [], suites: [{ title: 'Area', specs: [{ title: 'flow', tests: [{ results: [{ status: 'failed' }] }] }] }] }], errors: [] };

test('a run with flows is not broken, even when flows failed', () => {
  assert.equal(brokenRun({ report: ran, exitCode: 1, log: '1 failed' }), '');
  assert.equal(brokenRun({ report: ran, exitCode: 0 }), '');
});

test('a killed Playwright says it was killed, and that SIGKILL is most often memory', () => {
  assert.match(brokenRun({ report: null, exitCode: 137, log: '' }), /killed \(SIGKILL, exit 137\) before it wrote any results; that is most often .*memory/);
  assert.match(brokenRun({ report: null, exitCode: 143 }), /killed \(SIGTERM, exit 143\) before/);
});

test('a spec that fails to load is named with Playwright\'s own error', () => {
  const report = { suites: [], errors: [{ message: '\u001b[31mError: Cannot find module \'../seed/pr-406\'\u001b[39m\nRequire stack: ...', location: { file: '/repo/e2e/scout/pr-406-one-row.spec.ts', line: 3 } }] };
  assert.equal(brokenRun({ report, exitCode: 1 }), "Playwright couldn't load the flows (/repo/e2e/scout/pr-406-one-row.spec.ts:3): Error: Cannot find module '../seed/pr-406'");
});

test('with no results and no report error, the reason comes from what Playwright printed', () => {
  assert.equal(brokenRun({ report: null, exitCode: 1, log: 'Running 0 tests\nError: No tests found\n\n' }), 'Playwright exited with code 1 and wrote no results; its last word: Error: No tests found');
  assert.equal(brokenRun({ report: null, exitCode: 1, log: '' }), 'Playwright exited with code 1 and wrote no results, and printed nothing');
  assert.match(brokenRun({ report: { suites: [] }, exitCode: 0, log: 'done' }), /code 0 and ran no flows; its last word: done/);
});

// Scout's run on SmogSupport: `next dev` restarted for memory during the first pass, and three flows failed under it.
const pass = (title, status, extra = {}) => ({ title, tests: [{ projectName: 'desktop', status: status === 'passed' ? 'expected' : 'unexpected', results: [{ status, ...extra }] }] });
const firstPass = {
  config: { first: true },
  suites: [
    { title: 'core/shop-appointments.spec.ts', file: 'core/shop-appointments.spec.ts', specs: [], suites: [{ title: 'Shop appointments', file: 'core/shop-appointments.spec.ts', specs: [{ ...pass('history lists past appointments', 'failed'), file: 'core/shop-appointments.spec.ts' }, { ...pass('books one', 'passed'), file: 'core/shop-appointments.spec.ts' }] }] },
    { title: 'core/holiday-hours.spec.ts', file: 'core/holiday-hours.spec.ts', specs: [{ ...pass('closes the shop on a holiday', 'timedOut'), file: 'core/holiday-hours.spec.ts' }, { ...pass('skipped one', 'skipped'), file: 'core/holiday-hours.spec.ts' }] },
  ],
  errors: [],
};
// Playwright greps "project file describe… title" (with tags after it); `new RegExp(grep, 'i')` is how it reads --grep.
const grepMatches = (grep, line) => new RegExp(grep, 'i').test(line);

test('the second pass runs every flow that failed in the first, and none that passed or were skipped', () => {
  const grep = retryGrep([
    { title: 'Shop appointments › history lists past appointments', status: 'failed' },
    { title: 'Shop appointments › books one', status: 'passed' },
    { title: 'Holiday hours › closes the shop', status: 'timedOut' },
    { title: 'Holiday hours › closes the shop', status: 'failed' },
    { title: 'Later', status: 'skipped' },
  ]);
  assert.ok(grepMatches(grep, 'desktop core/shop-appointments.spec.ts Shop appointments history lists past appointments'));
  assert.ok(grepMatches(grep, 'mobile core/holiday-hours.spec.ts Holiday hours closes the shop @mobile'));
  assert.ok(!grepMatches(grep, 'desktop core/shop-appointments.spec.ts Shop appointments books one'));
  assert.ok(!grepMatches(grep, 'desktop core/later.spec.ts Later'));
  assert.equal(retryGrep([{ title: 'Smoke', status: 'passed' }]), '');
});

test('with SCOUT_ONLY_GREP set, the second pass runs only failed flows that grep also names', () => {
  const grep = retryGrep([{ title: 'Invoices › lists them', status: 'failed' }], 'Fleet.*lists them(?: @mobile)?$');
  assert.ok(grepMatches(grep, 'desktop core/shop-invoicing.spec.ts Fleet Invoices lists them'));
  // Failed, but HQ didn't ask for it; asked for, but it didn't fail.
  assert.ok(!grepMatches(grep, 'desktop core/invoicing.spec.ts Invoices lists them'));
  assert.ok(!grepMatches(grep, 'desktop core/fleet.spec.ts Fleet Other lists them'));
});

test('the second pass\'s results replace only the flows it ran, so the first pass\'s passes stay in the report', () => {
  const secondPass = {
    config: { second: true },
    suites: [
      { title: 'core/shop-appointments.spec.ts', file: 'core/shop-appointments.spec.ts', specs: [], suites: [{ title: 'Shop appointments', file: 'core/shop-appointments.spec.ts', specs: [{ ...pass('history lists past appointments', 'passed'), file: 'core/shop-appointments.spec.ts' }] }] },
      { title: 'core/holiday-hours.spec.ts', file: 'core/holiday-hours.spec.ts', specs: [{ ...pass('closes the shop on a holiday', 'failed', { error: { message: 'Error: expect(locator).toBeVisible() failed' } }), file: 'core/holiday-hours.spec.ts' }] },
    ],
    errors: [],
  };
  const out = mkdtempSync(join(tmpdir(), 'scout-merge-'));
  try {
    writeFileSync(join(out, 'results.json'), JSON.stringify(mergeRuns(firstPass, secondPass)));
    assert.deepEqual(
      loadTests(out).map((t) => [t.title, t.status, t.error]),
      [
        ['Shop appointments › history lists past appointments', 'passed', ''],
        ['Shop appointments › books one', 'passed', ''],
        ['closes the shop on a holiday', 'failed', 'Error: expect(locator).toBeVisible() failed'],
        ['skipped one', 'skipped', ''],
      ],
    );
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
  // The first pass's other fields are kept, and neither report is changed.
  assert.deepEqual(mergeRuns(firstPass, secondPass).config, { first: true });
  assert.equal(firstPass.suites[1].specs[0].tests[0].results[0].status, 'timedOut');
  // The same title in another project is another flow.
  const mobile = { suites: [{ title: 'core/holiday-hours.spec.ts', specs: [{ title: 'closes the shop on a holiday', file: 'core/holiday-hours.spec.ts', tests: [{ projectName: 'mobile', status: 'expected', results: [{ status: 'passed' }] }] }] }] };
  assert.equal(mergeRuns(firstPass, mobile).suites[1].specs[0].tests[0].results[0].status, 'timedOut');
});

test('second-pass.mjs merges the second pass and its steps over the first pass kept aside', () => {
  const out = mkdtempSync(join(tmpdir(), 'scout-second-'));
  const first = join(out, 'first-pass');
  const cli = (...args) => execFileSync(process.execPath, [fileURLToPath(new URL('./second-pass.mjs', import.meta.url)), ...args], { env: { ...process.env, SCOUT_OUT: out, SCOUT_ONLY_GREP: '' }, encoding: 'utf8' });
  try {
    writeFileSync(join(out, 'results.json'), JSON.stringify(firstPass));
    assert.ok(grepMatches(cli('grep'), 'desktop core/holiday-hours.spec.ts closes the shop on a holiday'));
    mkdirSync(first);
    writeFileSync(join(first, 'results.json'), JSON.stringify(firstPass));
    writeFileSync(join(first, 'steps.json'), JSON.stringify({ version: 1, tests: { 'desktop|shop-appointments.spec.ts|Shop appointments › books one': { status: 'passed', steps: [{ category: 'pw:api', title: 'Click getByRole(\'button\', { name: \'Book\' })' }] } } }));
    const again = { suites: [{ title: 'core/holiday-hours.spec.ts', specs: [{ ...pass('closes the shop on a holiday', 'passed'), file: 'core/holiday-hours.spec.ts' }] }] };
    writeFileSync(join(out, 'results.json'), JSON.stringify(again));
    writeFileSync(join(out, 'steps.json'), JSON.stringify({ version: 1, tests: { 'desktop|holiday-hours.spec.ts|closes the shop on a holiday': { status: 'passed', steps: [] } } }));
    cli('merge', first);
    const rows = loadTests(out);
    assert.deepEqual(rows.map((t) => [t.title, t.status]), [
      ['Shop appointments › history lists past appointments', 'failed'],
      ['Shop appointments › books one', 'passed'],
      ['closes the shop on a holiday', 'passed'],
      ['skipped one', 'skipped'],
    ]);
    assert.deepEqual(rows[1].steps.map((s) => s.text), ['Click the “Book” button']);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});
