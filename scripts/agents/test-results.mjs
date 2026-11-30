/**
 * Sends a CI run's unit or integration test results to Agent HQ's Tests tab (POST /api/tests/results).
 * Reads the JSON report vitest (`--reporter=json --outputFile=…`) or jest (`--json --outputFile=…`)
 * wrote. Run it from the repo's own CI, after the tests, even when they failed:
 *
 *   node .crew/scripts/agents/test-results.mjs <unit|integration> <results.json>
 *
 * HQ takes results only from a `pull_request` run, or a `push` to the default branch or a `release/*`
 * branch, so any other run is skipped. Never fails the job over HQ: a missing results file, no
 * AGENT_HQ_URL, no OIDC token or a refusal is a warning. Only a wrong level (a mistake in the workflow) fails.
 *
 * Env: AGENT_HQ_URL, ACTIONS_ID_TOKEN_REQUEST_URL/TOKEN (the job needs `permissions: id-token: write`),
 * and GitHub's own GITHUB_* variables. Snippet: docs/reference.md, "Unit and integration results".
 */
import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/** HQ's limit per report: a bigger suite posts several. */
const PER_REPORT = 2000;

/** First line worth reading of an error: no colour codes, no blank lines, no jest `●` headings. */
function firstLine(message) {
  // eslint-disable-next-line no-control-regex
  const text = String(message ?? '').replace(/\u001b\[[0-9;]*m/g, '');
  const line = text.split('\n').map((l) => l.trim()).find((l) => l && !l.startsWith('●'));
  return line ? line.slice(0, 500) : undefined;
}

/** The test file relative to the repo root, with forward slashes; a path outside the repo stays as it is. */
function repoPath(name, root) {
  const file = String(name ?? '');
  if (!file || !isAbsolute(file)) return file;
  const rel = relative(root, file);
  return rel && !rel.startsWith('..') && !isAbsolute(rel) ? rel.split(sep).join('/') : file;
}

/**
 * Turns a vitest or jest JSON report into TestResultsManifest `tests`. Skipped, pending and todo tests
 * are dropped (HQ drops them anyway). A test file that failed with no failed test in it (it failed to
 * load, or a hook such as `beforeAll`/`afterAll` threw) also gets one `error` test titled with its path,
 * keeping the reason, so the file doesn't show green while CI is red.
 */
export function toTests(json, root = process.cwd()) {
  if (!Array.isArray(json?.testResults)) throw new Error('Not a vitest or jest JSON report: it has no `testResults`');
  const tests = [];
  for (const suite of json.testResults) {
    const file = repoPath(suite.name, root);
    const cases = suite.assertionResults ?? [];
    for (const t of cases) {
      if (t.status !== 'passed' && t.status !== 'failed') continue;
      const row = { title: [...(t.ancestorTitles ?? []), t.title].filter(Boolean).join(' › '), file, status: t.status };
      if (typeof t.duration === 'number') row.seconds = t.duration / 1000;
      if (t.status === 'failed') row.error = firstLine(t.failureMessages?.[0]) ?? 'Failed';
      tests.push(row);
    }
    // A file can fail with no failed test in it: it failed to load (no tests), or a hook failed after
    // its tests passed (jest's `afterAll`) or before they ran (vitest's `beforeAll` leaves them skipped).
    if (suite.status === 'failed' && !cases.some((t) => t.status === 'failed')) {
      tests.push({ title: file, file, status: 'error', error: firstLine(suite.message || suite.failureMessage) ?? 'The test file failed to run' });
    }
  }
  return tests;
}

/**
 * Where this run counts in HQ, from GitHub's env and event payload: `{ repo, pr?, branch, sha, runUrl }`,
 * or `{ skip: why }` for a run HQ would refuse (a push to another branch, a manual or scheduled run).
 */
export function runContext(env, event) {
  const repo = env.GITHUB_REPOSITORY;
  const runUrl = env.GITHUB_RUN_ID ? `${env.GITHUB_SERVER_URL || 'https://github.com'}/${repo}/actions/runs/${env.GITHUB_RUN_ID}` : undefined;
  const name = env.GITHUB_EVENT_NAME;
  if (name === 'pull_request') {
    const pr = event?.pull_request;
    return { repo, pr: Number(pr?.number), branch: pr?.head?.ref || env.GITHUB_HEAD_REF, sha: pr?.head?.sha || env.GITHUB_SHA, runUrl };
  }
  if (name === 'push') {
    const branch = String(env.GITHUB_REF || '').startsWith('refs/heads/') ? env.GITHUB_REF_NAME : '';
    const main = event?.repository?.default_branch;
    if (!branch) return { skip: `a push to ${env.GITHUB_REF} is not a branch` };
    if (branch !== main && !branch.startsWith('release/')) return { skip: `a push to ${branch} is neither the default branch nor release/*` };
    return { repo, branch, sha: env.GITHUB_SHA, runUrl };
  }
  return { skip: `a ${name || 'local'} run is not one HQ records (only pull_request, and push to the default branch or release/*)` };
}

/** The reports to post for one level: one, or several of up to 2000 tests each for a bigger suite. */
export function reports(context, level, tests) {
  const chunks = [];
  for (let i = 0; i < tests.length; i += PER_REPORT) chunks.push(tests.slice(i, i + PER_REPORT));
  return (chunks.length ? chunks : [[]]).map((chunk) => ({ ...context, level, tests: chunk }));
}

const warn = (message) => console.log(`::warning::[TestResults] ${message}`);

async function main([level, file]) {
  if (level !== 'unit' && level !== 'integration') {
    console.error('[TestResults] Usage: test-results.mjs <unit|integration> <results.json>; the level must be unit or integration');
    process.exitCode = 1;
    return;
  }
  if (!file || !existsSync(file)) return warn(`No results file at "${file}": the tests didn't write one, so nothing was sent to HQ`);
  const tests = toTests(JSON.parse(readFileSync(file, 'utf8')), process.env.GITHUB_WORKSPACE || process.cwd());
  const hq = (process.env.AGENT_HQ_URL || '').replace(/\/$/, '');
  if (!hq) return console.log(`[TestResults] ${tests.length} ${level} test result(s) read; no Agent HQ set (AGENT_HQ_URL), so nothing was sent`);

  const { GITHUB_EVENT_PATH: eventPath } = process.env;
  const event = eventPath && existsSync(eventPath) ? JSON.parse(readFileSync(eventPath, 'utf8')) : {};
  const context = runContext(process.env, event);
  if (context.skip) return console.log(`[TestResults] Not sent to HQ: ${context.skip}`);

  const { ACTIONS_ID_TOKEN_REQUEST_URL: url, ACTIONS_ID_TOKEN_REQUEST_TOKEN: token } = process.env;
  if (!url || !token) return warn('No GitHub OIDC token available: the job needs `permissions: id-token: write`');
  const oidc = await fetch(`${url}&audience=agent-hq`, { headers: { Authorization: `bearer ${token}` }, signal: AbortSignal.timeout(15000) });
  if (!oidc.ok) return warn(`GitHub refused an OIDC token (${oidc.status})`);
  const jwt = (await oidc.json()).value;

  let recorded = 0;
  for (const body of reports(context, level, tests)) {
    const res = await fetch(`${hq}/api/tests/results`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${jwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30000),
    });
    const text = await res.text();
    if (res.status === 401) {
      return warn("HQ didn't accept this run's token (401). Check the job has `permissions: id-token: write` and AGENT_HQ_URL is your HQ");
    }
    if (!res.ok) return warn(`HQ refused the ${level} results (${res.status}): ${text.slice(0, 300)}`);
    recorded += Number(JSON.parse(text).recorded) || 0;
  }
  console.log(`[TestResults] Sent ${tests.length} ${level} test result(s) to HQ (${recorded} recorded)`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  await main(process.argv.slice(2)).catch((error) => warn(`Couldn't send the results to HQ: ${error instanceof Error ? error.message : error}`));
}
