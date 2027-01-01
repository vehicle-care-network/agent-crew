/**
 * Reads Playwright's `results.json` into one row per test. Shared by `report.mjs` (the PR comment) and
 * `upload-evidence.mjs` (Agent HQ), so both describe a run the same way.
 */
import { existsSync, readFileSync } from 'node:fs';
import { loadSteps, stepsFor } from './steps.mjs';

/**
 * Loads every test in run order, or null when Playwright wrote no results. Each row also carries its
 * `steps` (what the flow did and checked, from `steps.json`; `[]` for runs without the reporter).
 */
export function loadTests(out) {
  const resultsPath = `${out}/results.json`;
  if (!existsSync(resultsPath)) return null;
  const index = loadSteps(out);
  const changedPath = `${out}/changed-files.txt`;
  const changed = existsSync(changedPath) ? readFileSync(changedPath, 'utf8').split('\n') : [];
  const rows = JSON.parse(readFileSync(resultsPath, 'utf8'))
    .suites.flatMap((s) => collectTests(s))
    .map((row) => ({ ...row, steps: stepsFor(row, index) }));
  return markInPr(rows, changed);
}

/**
 * Marks the rows whose spec the pull request itself adds or edits (`inPr`). `changed` is the PR's file
 * list, as repo paths; a row's `file` is relative to the Scout test folder, wherever the repo keeps it,
 * so a changed path matches when it ends with that file.
 */
export function markInPr(rows, changed) {
  const paths = changed.map((p) => p.trim()).filter(Boolean);
  if (!paths.length) return rows;
  return rows.map((row) => {
    const file = String(row.file || '');
    return file && paths.some((p) => p === file || p.endsWith(`/${file}`)) ? { ...row, inPr: true } : row;
  });
}

/** Reads an attachment's bytes whether Playwright wrote it to disk or inlined it as base64. */
export function attachmentBytes(attachment) {
  return attachment.body ? Buffer.from(attachment.body, 'base64') : readFileSync(attachment.path);
}

export const isCore = (test) => /(^|\/)core\//.test(test.file);
/** A flow kept with the product (`e2e/scout/features/<area>/`), promoted from a PR run in Agent HQ. */
export const isFeature = (test) => /(^|\/)features\//.test(test.file);
/** Where a flow comes from: the committed core suite, a kept feature flow, or this run's own spec. */
export const scopeOf = (test) => (isCore(test) ? 'core' : isFeature(test) ? 'feature' : 'pr');
/**
 * Whether a flow speaks to this pull request: Scout's own for the run, a kept flow of an area it touches,
 * or a committed core spec the PR itself adds or edits. A PR that repairs a core flow is tested by that
 * flow, so the flow's folder alone doesn't make it "core only".
 */
export const coversPr = (test) => !isCore(test) || test.inPr === true;

/** Chromium's errors for a page that couldn't be opened because nothing was listening, or the server went away. */
const NO_ANSWER_CODE = /net::ERR_(CONNECTION_REFUSED|CONNECTION_RESET|CONNECTION_CLOSED|EMPTY_RESPONSE|SOCKET_NOT_CONNECTED)/;
const NO_ANSWER = new RegExp(`${NO_ANSWER_CODE.source} at (\\S+)`);
/** A page error from a script the dev server cut off while it restarted: a file served half, or a chunk gone. */
const CUT_OFF = /^page error: .*(Invalid or unexpected token|Unexpected end of input|ChunkLoadError|Loading chunk \S+ failed)/;

/**
 * The flows that failed only because the app under test wasn't answering: a navigation to the app's own
 * address (`baseUrl`; any local address when it isn't known) that was refused or dropped. Such a failure
 * is the environment going down, not the code: record.sh runs these again on an app that is up, and
 * never reports one as a failed flow.
 *
 * With `byConsole`, a flow whose page loaded but then lost the app counts too: its `scout-console` shows
 * a request refused or dropped (Chromium's "Failed to load resource: net::ERR_…" names no address, so one
 * naming no other host counts) or a fetch that failed to the app's own address or a path on it. Its
 * assertion then times out, which says nothing about the code. record.sh uses this on the first run only,
 * to decide on a second one, and on the second only when `next dev` went down during it (below): a flow
 * failing again on an app that stayed up is reported as failed.
 *
 * With `cutOff` (record.sh sets it when `next dev` restarted or went down during the run), a flow whose
 * only problems are page errors of a script cut off mid-restart (`CUT_OFF`) counts too: its page never ran,
 * so sign-in or the first click never happened, which says nothing about the code.
 */
export function unreachable(rows, baseUrl = '', { byConsole = false, cutOff = false } = {}) {
  let origin = '';
  try {
    origin = baseUrl ? new URL(baseUrl).origin : '';
  } catch {
    origin = '';
  }
  const isApp = (url) =>
    origin ? url === origin || url.startsWith(`${origin}/`) || url.startsWith(`${origin}?`) : /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|\?|$)/.test(url);
  const lostApp = (problem) => {
    if (!problem.startsWith('console: ')) return false;
    const urls = problem.match(/https?:\/\/[^\s'"()]+/g) || [];
    if (urls.length) return (NO_ANSWER_CODE.test(problem) || /Failed to fetch/.test(problem)) && urls.some(isApp);
    if (NO_ANSWER_CODE.test(problem)) return true;
    return /Failed to fetch/.test(problem) && /(^|[\s'"(])\/[^\s/]/.test(problem.slice('console: '.length));
  };
  return rows.filter((row) => {
    if (row.status === 'passed' || row.status === 'skipped') return false;
    const url = NO_ANSWER.exec(row.error || '')?.[2];
    if (url && isApp(url)) return true;
    const problems = row.problems || [];
    if (byConsole && problems.some(lostApp)) return true;
    return cutOff && problems.length > 0 && problems.every((p) => CUT_OFF.test(p));
  });
}

/**
 * A test's status for Scout, from Playwright's verdict on the test (`expected`, `unexpected`, `flaky`,
 * `skipped`) and its last attempt's result. A `test.fail()` flow that failed as declared is `expected`
 * with a 'failed' attempt: it passed. One that passed instead is `unexpected` with a 'passed' attempt:
 * it failed (the bug it documents may be fixed, so the annotation should go).
 */
export function statusOf(t, result) {
  const status = result.status || 'skipped';
  if (status === 'skipped') return status;
  if (t.status === 'expected' || recovered(t, result)) return 'passed';
  if (passedDespiteFail(t, result)) return 'failed';
  return status;
}

/**
 * Whether a failed attempt failed only on a wait that ran out of time: a page or element that didn't show
 * up (`toBeVisible`, `toBeAttached`, `toBeInViewport`, `toHaveURL`), an action or `waitFor…` that timed out,
 * or the test's own timeout. Never a wrong value, count or text (`toHaveText`, `toHaveCount`, `toBe`…),
 * even though those wait too, and never when any of the attempt's errors is one.
 */
const WAITED_FOR = /expect\((?:locator|page)\)\.(?:toBeVisible|toBeAttached|toBeInViewport|toHaveURL)\(/;
const RAN_OUT = /\bTimeoutError\b|\bTimeout \d+ms exceeded|\bTest timeout of \d+ms exceeded/;
export function timedOutOnly(result) {
  if (result?.status !== 'failed' && result?.status !== 'timedOut') return false;
  const messages = (result.errors?.length ? result.errors : [result.error]).map((e) => plain(e?.message)).filter(Boolean);
  if (!messages.length) return result.status === 'timedOut';
  return messages.every((m) => RAN_OUT.test(m) || WAITED_FOR.test(m));
}

/**
 * Whether `result` is a `test.fail()` flow's attempt that passed: an unexpected pass, so the flow failed.
 * Retried (`--retries=1`), such a flow can fail as declared on its second attempt and come back `flaky`;
 * the pass still stands, and is the attempt reported.
 */
const passedDespiteFail = (t, result) =>
  result.status === 'passed' && (t.status === 'unexpected' || (t.status === 'flaky' && t.expectedStatus === 'failed'));

/** The status Playwright expects of an attempt: 'failed' for a `test.fail()` flow, else 'passed'. */
const expectedOf = (t) => t.expectedStatus || 'passed';

/**
 * Whether `result` is the attempt that came out as expected after an earlier one didn't (a `flaky` test):
 * a pass, or a `test.fail()` flow failing as declared. `attemptOf` only reports it when every attempt
 * that didn't come out as expected merely timed out, so the row passed on retry.
 */
const recovered = (t, result) => t.status === 'flaky' && result.status === expectedOf(t);

/**
 * The attempt a row reports. record.sh runs each failed flow once more (`--retries=1`): `next dev`
 * compiles a page on its first visit, which can take longer than a check waits, and a guarded page can't
 * be warmed before sign-in. A flow that passed on retry (`flaky`) counts as passed only when every failed
 * attempt merely timed out; one that failed on a wrong value first is reported failed, from that attempt.
 * A `test.fail()` flow follows the same rule, with "failed as declared" in place of "passed": one whose
 * first attempt timed out and whose retry failed as declared passes; one that passed (an unexpected pass)
 * is reported from that pass.
 */
function attemptOf(t) {
  const results = t.results || [];
  const last = results[results.length - 1] || {};
  if (t.status !== 'flaky') return last;
  const missed = results.filter((r) => r.status !== expectedOf(t) && r.status !== 'skipped');
  return missed.every(timedOutOnly) ? last : missed[missed.length - 1];
}

/** For a flow that passed on retry, the first line of what its timed-out attempt said. */
function retriedAfter(t, result) {
  if (!recovered(t, result)) return undefined;
  const missed = (t.results || []).find((r) => r.status !== expectedOf(t) && r.status !== 'skipped');
  return plain(missed?.error?.message).split('\n')[0] || 'timed out';
}

/** The first line of the failure, or why a `test.fail()` flow that passed counts as failed; '' when it passed. */
function errorOf(t, result) {
  if (t.status === 'expected' || recovered(t, result)) return '';
  if (passedDespiteFail(t, result)) return 'Marked test.fail() but passed: remove the annotation if the bug it documents is fixed.';
  return result.error?.message?.replace(/\u001b\[[0-9;]*m/g, '').split('\n')[0] || '';
}

const SIGNALS = { 1: 'SIGHUP', 2: 'SIGINT', 6: 'SIGABRT', 9: 'SIGKILL', 11: 'SIGSEGV', 15: 'SIGTERM' };
const plain = (text) => String(text || '').replace(/\u001b\[[0-9;]*m/g, '');

/**
 * Why a Playwright run left nothing to report, or '' when it ran flows (failed flows included: those are
 * results, not a broken run). `report` is the parsed results.json (null when Playwright wrote none),
 * `exitCode` its exit status and `log` what it printed. record.sh reads it after each run, so a run that
 * was killed or couldn't load a spec says so instead of reaching HQ as "No Playwright results".
 */
export function brokenRun({ report, exitCode, log = '' }) {
  const count = (suite) => (suite.specs || []).reduce((n, spec) => n + (spec.tests || []).length, 0) + (suite.suites || []).reduce((n, s) => n + count(s), 0);
  if (report && (report.suites || []).reduce((n, s) => n + count(s), 0) > 0) return '';
  const code = Number(exitCode);
  if (code > 128) {
    const name = SIGNALS[code - 128] || `signal ${code - 128}`;
    return `Playwright was killed (${name}, exit ${code}) before it wrote any results${code === 137 ? '; that is most often the runner running out of memory' : ''}`;
  }
  const loadError = report?.errors?.[0];
  if (loadError) {
    const where = loadError.location?.file ? ` (${loadError.location.file}${loadError.location.line ? `:${loadError.location.line}` : ''})` : '';
    return `Playwright couldn't load the flows${where}: ${plain(loadError.message).split('\n')[0].trim()}`;
  }
  const lines = plain(log).split('\n').map((l) => l.trim()).filter(Boolean);
  const said = [...lines].reverse().find((l) => /error|cannot|not found|no tests found/i.test(l)) || lines[lines.length - 1];
  const what = report ? 'ran no flows' : 'wrote no results';
  return `Playwright exited with ${Number.isFinite(code) ? `code ${code}` : 'an unknown status'} and ${what}${said ? `; its last word: ${said}` : ', and printed nothing'}`;
}

function collectTests(suite, path = []) {
  const here = suite.title && !suite.title.endsWith('.ts') ? [...path, suite.title] : path;
  const rows = (suite.specs || []).flatMap((spec) =>
    spec.tests.map((t) => {
      const result = attemptOf(t);
      const attachments = result.attachments || [];
      const consoleNote = attachments.find((a) => a.name === 'scout-console');
      const consoleText = consoleNote ? attachmentBytes(consoleNote).toString() : '';
      return {
        file: spec.file,
        title: [...here, spec.title].join(' › '),
        project: t.projectName,
        status: statusOf(t, result),
        seconds: Math.round((result.duration || 0) / 1000),
        // Step screenshots attached with evidence(), in order; `screenshot` is Playwright's own final one.
        shots: attachments.filter((a) => a.contentType === 'image/png' && a.name !== 'screenshot'),
        finalShot: attachments.find((a) => a.name === 'screenshot' && a.contentType === 'image/png') || null,
        video: attachments.find((a) => a.name === 'video' && a.path) || null,
        // One entry per problem; a single console error can span several lines.
        problems: consoleText ? consoleText.split(/\n(?=console: |page error: |HTTP \d)/).filter(Boolean) : [],
        error: errorOf(t, result),
        retried: retriedAfter(t, result),
      };
    }),
  );
  return rows.concat((suite.suites || []).flatMap((s) => collectTests(s, here)));
}
