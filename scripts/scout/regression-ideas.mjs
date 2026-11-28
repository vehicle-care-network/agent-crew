/**
 * Turns a regression run's failures into ideas for Agent HQ's inbox: one per bug Scout wrote in
 * bugs.json, and one per failed committed flow it didn't cover, each with steps to reproduce. Prints a
 * JSON array for `.crew/scripts/agents/hq.mjs ideas-post`. Known issues stay deduplicated by fingerprint
 * in HQ.
 *
 * HQ files a Bolt mission from an idea, and Bolt starts by reproducing the flow from a committed spec, so
 * only committed flows (`core/`, `features/`) count: a spec Scout wrote for this run (`regression/`,
 * `pr-*`, `smoke/`) isn't in the repo, and a failure there becomes no idea. A bug whose `flow` names no
 * committed spec is still filed, but says so, so nobody takes its title for a test to run.
 */
import { existsSync, readFileSync } from 'node:fs';
import { loadTests, scopeOf } from './results.mjs';

const out = process.env.SCOUT_OUT || 'scout-out';
/** Playwright reports a spec's `file` relative to the Scout test folder (playwright.scout.config.ts); ideas name it as a repo path. */
const SCOUT_DIR = 'e2e/scout';
const repoPath = (file) => (String(file).startsWith(`${SCOUT_DIR}/`) ? String(file) : `${SCOUT_DIR}/${file}`);
const runUrl = `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`;
const tests = loadTests(out) ?? [];
const committed = tests.filter((t) => scopeOf(t) !== 'pr');
const failed = committed.filter((t) => t.status !== 'passed' && t.status !== 'skipped');
let bugs = [];
try {
  bugs = existsSync(`${out}/bugs.json`) ? JSON.parse(readFileSync(`${out}/bugs.json`, 'utf8')) : [];
} catch {
  bugs = [];
}
if (!Array.isArray(bugs)) bugs = [];

const slug = (s) =>
  String(s)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80);
const matches = (flow, t) => Boolean(flow) && (t.title === flow || t.title.endsWith(flow) || flow.endsWith(t.title));
const impact = { critical: 'critical', major: 'high', minor: 'normal' };
const ideas = [];

for (const b of bugs) {
  const flow = typeof b.flow === 'string' ? b.flow.trim() : '';
  const spec = committed.find((t) => matches(flow, t));
  // The spec Scout ran for a flow nothing committed covers (its own scratch spec), so the title is traceable.
  const scratch = spec ? null : tests.find((t) => matches(flow, t));
  const steps = `Steps to reproduce:\n${(b.steps || []).map((s, i) => `${i + 1}. ${s}`).join('\n')}`;
  const uncovered = `\n\nNo committed spec covers this flow (${flow ? `"${flow}"` : 'no flow named'}): ${scratch ? `Scout's own spec for this run was ${repoPath(scratch.file)}, which isn't in the repo` : "Scout's report has no test by that title"}. Write the spec before fixing it.`;
  ideas.push({
    // An uncovered bug isn't titled like a regression, so nobody takes its flow for a committed test to run.
    title: `${spec ? 'Regression' : 'Uncovered bug'}: ${String(b.title || flow).slice(0, 100)}`,
    category: 'bug',
    impact: impact[b.severity] ?? 'high',
    effort: 'M',
    confidence: spec ? 'high' : 'medium',
    why: `Scout's regression run on main found this. Expected: ${b.expected || 'see steps'}. Actual: ${b.actual || 'see steps'}.${spec ? ` Committed spec: ${repoPath(spec.file)} (${spec.title}).` : ' No committed spec covers it.'}`,
    suggestion: `${steps}${spec ? '' : uncovered}\n\nEvidence: ${runUrl}`,
    evidence: spec ? [{ path: repoPath(spec.file), note: `committed spec for ${spec.title}` }] : scratch ? [{ path: repoPath(scratch.file), note: "Scout's own spec for this run, not committed" }] : [],
    fingerprint: `regression:${slug(flow || b.title)}`,
  });
}
for (const t of failed) {
  if (bugs.some((b) => typeof b.flow === 'string' && matches(b.flow.trim(), t))) continue;
  ideas.push({
    title: `Regression: ${t.title}`.slice(0, 110),
    category: 'bug',
    impact: 'high',
    effort: 'M',
    confidence: 'medium',
    why: `This committed flow (${repoPath(t.file)}) failed on main in Scout's regression run: ${t.error || 'no assertion message'}.`,
    suggestion: `Steps that worked before the failure:\n${t.shots.map((a, i) => `${i + 1}. ${a.name}`).join('\n') || '(none recorded)'}\n\nWatch the run's video in Agent HQ (Missions → main health). Run: ${runUrl}`,
    evidence: [{ path: repoPath(t.file), note: `committed spec for ${t.title}` }],
    fingerprint: `regression:${slug(t.title)}`,
  });
}
console.log(JSON.stringify(ideas.slice(0, 8)));
