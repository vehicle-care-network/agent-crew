// node --test scripts/agents/test-results.test.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { reports, runContext, toTests } from './test-results.mjs';

const fixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));
const root = '/home/runner/work/shop/shop';

test('converts vitest JSON: titles with describe blocks, repo-relative files, seconds, first error line', () => {
  assert.deepEqual(toTests(fixture('vitest-results.json'), root), [
    { title: 'price › adds tax', file: 'lib/price.test.ts', status: 'passed', seconds: 0.004 },
    { title: 'price › rounds to cents', file: 'lib/price.test.ts', status: 'failed', seconds: 0.0024, error: 'AssertionError: expected 10.01 to be 10 // Object.is equality' },
    { title: 'formats a plate number', file: 'lib/plates.test.ts', status: 'passed', seconds: 0.00031 },
    // A file that failed to load ran no test: it is reported as one errored test, so it isn't lost.
    { title: 'lib/broken.test.ts', file: 'lib/broken.test.ts', status: 'error', error: 'Failed to load url ./missing (resolved id: ./missing) in /home/runner/work/shop/shop/lib/broken.test.ts. Does the file exist?' },
    // A failed beforeAll leaves the file's tests skipped and none failed: the file's error is still reported.
    { title: 'lib/garage.test.ts', file: 'lib/garage.test.ts', status: 'error', error: 'Error: connect ECONNREFUSED 127.0.0.1:5432' },
  ]);
});

test('converts jest JSON: pending tests are dropped, a suite that failed to run or failed in a hook is an error with its cause', () => {
  assert.deepEqual(toTests(fixture('jest-results.json'), root), [
    { title: 'bookings › cancel › frees the slot', file: 'src/bookings.test.js', status: 'passed', seconds: 0.012 },
    { title: 'bookings › cancel › marks the booking cancelled', file: 'src/bookings.test.js', status: 'failed', seconds: 0.007, error: 'Error: expect(received).toBe(expected) // Object.is equality' },
    { title: 'src/invoices.test.js', file: 'src/invoices.test.js', status: 'error', error: "Cannot find module './db' from 'src/invoices.test.js'" },
    // A throwing afterAll fails the file after every test in it passed: the tests and the file's error are both kept.
    { title: 'payments › charges the card', file: 'src/payments.test.js', status: 'passed', seconds: 0.005 },
    { title: 'src/payments.test.js', file: 'src/payments.test.js', status: 'error', error: 'Error: the payments mock server is still listening' },
  ]);
});

test('a file already relative, or outside the repo, keeps its path; a missing duration is left out', () => {
  const json = {
    testResults: [
      { name: 'lib/a.test.ts', assertionResults: [{ ancestorTitles: [], title: 'a', status: 'passed', duration: null }] },
      { name: '/tmp/elsewhere/b.test.ts', assertionResults: [{ ancestorTitles: [], title: 'b', status: 'passed' }] },
    ],
  };
  assert.deepEqual(toTests(json, root), [
    { title: 'a', file: 'lib/a.test.ts', status: 'passed' },
    { title: 'b', file: '/tmp/elsewhere/b.test.ts', status: 'passed' },
  ]);
});

test('not a vitest or jest report: says so instead of posting nothing', () => {
  assert.throws(() => toTests({ suites: [] }, root), /testResults/);
});

const event = (extra) => ({ repository: { default_branch: 'main' }, ...extra });
const base = { GITHUB_REPOSITORY: 'owner/shop', GITHUB_SERVER_URL: 'https://github.com', GITHUB_RUN_ID: '123', GITHUB_SHA: 'f'.repeat(40) };

test('a pull_request run reports at its PR, with the head branch and head commit', () => {
  const pr = { number: 12, head: { ref: 'feature/price-tax', sha: 'a'.repeat(40) } };
  assert.deepEqual(runContext({ ...base, GITHUB_EVENT_NAME: 'pull_request', GITHUB_REF: 'refs/pull/12/merge' }, event({ pull_request: pr })), {
    repo: 'owner/shop',
    pr: 12,
    branch: 'feature/price-tax',
    sha: 'a'.repeat(40),
    runUrl: 'https://github.com/owner/shop/actions/runs/123',
  });
});

test('a push reports on the default branch and on release/*, and is skipped on any other branch', () => {
  const push = (branch) => runContext({ ...base, GITHUB_EVENT_NAME: 'push', GITHUB_REF: `refs/heads/${branch}`, GITHUB_REF_NAME: branch }, event({}));
  assert.deepEqual(push('main'), { repo: 'owner/shop', branch: 'main', sha: 'f'.repeat(40), runUrl: 'https://github.com/owner/shop/actions/runs/123' });
  assert.equal(push('release/v2026.11.29').branch, 'release/v2026.11.29');
  assert.match(push('feature/price-tax').skip, /feature\/price-tax/);
  assert.match(push('releases-old').skip, /releases-old/);
  // A tag push is not a branch.
  assert.ok(runContext({ ...base, GITHUB_EVENT_NAME: 'push', GITHUB_REF: 'refs/tags/v1', GITHUB_REF_NAME: 'v1' }, event({})).skip);
});

test('any other event is skipped', () => {
  for (const name of ['workflow_dispatch', 'schedule', 'pull_request_target']) {
    assert.match(runContext({ ...base, GITHUB_EVENT_NAME: name, GITHUB_REF: 'refs/heads/main', GITHUB_REF_NAME: 'main' }, event({})).skip, new RegExp(name));
  }
});

test('one report per level; a suite over 2000 tests is split into several', () => {
  const context = { repo: 'owner/shop', branch: 'main', sha: 'f'.repeat(40) };
  const many = Array.from({ length: 4001 }, (_, i) => ({ title: `t${i}`, status: 'passed' }));
  const split = reports(context, 'unit', many);
  assert.deepEqual(split.map((r) => r.tests.length), [2000, 2000, 1]);
  assert.deepEqual(split.flatMap((r) => r.tests), many);
  assert.ok(split.every((r) => r.level === 'unit' && r.repo === 'owner/shop' && r.branch === 'main'));
  // A run with no tests still reports once, so HQ sees the run.
  assert.deepEqual(reports(context, 'integration', []), [{ ...context, level: 'integration', tests: [] }]);
});

// Runs the script as CI would, without Agent HQ, and returns what it printed. It must never fail the job.
function run(args, env = {}) {
  const script = new URL('./test-results.mjs', import.meta.url).pathname;
  const { AGENT_HQ_URL, GITHUB_EVENT_NAME, GITHUB_EVENT_PATH, ...rest } = process.env;
  return execFileSync('node', [script, ...args], { env: { ...rest, ...env }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

test('without AGENT_HQ_URL, or on a run HQ would refuse, it skips and exits 0', () => {
  const file = new URL('./fixtures/vitest-results.json', import.meta.url).pathname;
  assert.doesNotThrow(() => run(['unit', file]));
  assert.doesNotThrow(() => run(['unit', file], { AGENT_HQ_URL: 'http://127.0.0.1:9', GITHUB_EVENT_NAME: 'workflow_dispatch' }));
  // A results file the tests never wrote (they crashed first) is a warning, not a second failure.
  assert.doesNotThrow(() => run(['unit', '/nonexistent/results.json'], { AGENT_HQ_URL: 'http://127.0.0.1:9' }));
});

test('a wrong level is a mistake in the workflow and fails', () => {
  assert.throws(() => run(['e2e', 'results.json']), /unit or integration/);
});
