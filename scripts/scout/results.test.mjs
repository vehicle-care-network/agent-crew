// node --test scripts/scout/results.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { brokenRun, coversPr, markInPr, scopeOf, unreachable } from './results.mjs';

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
