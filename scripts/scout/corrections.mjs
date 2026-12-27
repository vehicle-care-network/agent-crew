/**
 * Existing flows and intended changes. When a change alters behaviour on purpose, a committed flow (core,
 * or kept under `e2e/scout/features/`) that still asserts the old behaviour fails, and that failure is not
 * a bug. Scout's agent says which it is for each such flow in `scout-out/corrections.json` (PROMPT.md,
 * "Existing flows and intended changes"), and rewrites the spec of the ones that are the intended change.
 *
 * This is the part the agent doesn't get to decide. A corrected flow must still test: the run compares
 * each corrected spec with the copy it started from (`guard`), and one that was deleted, skipped, narrowed
 * or left with fewer checks is put back as it was, so its flow fails as before and the report says why the
 * correction was refused. A committed spec the agent changed without declaring it is put back too. What
 * passes is listed for the recorded run to keep (`corrections.keep`, read by pieces.sh and scout.sh) and
 * sent to Agent HQ with the evidence, which commits the corrected spec to the branch.
 *
 *   node .crew/scripts/scout/corrections.mjs snapshot <dir>   # before the agent: the committed suites as laid out
 *   node .crew/scripts/scout/corrections.mjs asked            # SCOUT_INTENDED (from HQ) → scout-out/intended.json; prints how many
 *   node .crew/scripts/scout/corrections.mjs settle <dir>     # after the agent: check, put back, write the checked list
 *   node .crew/scripts/scout/corrections.mjs candidates       # after the recorded run: failed existing flows nobody judged → scout-out/triage.json; prints how many
 *
 * Env: SCOUT_OUT (default scout-out), SCOUT_INTENDED (JSON from HQ: the flows a person or a mission aboard
 * a release marked as intended), SCOUT_ADJUST (a person's own adjustment: kept flows it changes stay).
 */
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadTests, scopeOf } from './results.mjs';

/** What Scout may say about an existing flow that failed. Anything else is dropped. */
export const DECISIONS = ['intended', 'regression', 'cant-tell'];
/** The committed suites: the only specs a correction may touch. */
export const SUITES = ['e2e/scout/core', 'e2e/scout/features'];

const text = (v, max) => String(v ?? '').trim().slice(0, max);

/** A path as the repo has it: `core/x.spec.ts` (as the results name a spec) becomes `e2e/scout/core/x.spec.ts`. '' when it points outside the repo. */
export function repoPath(p) {
  const path = String(p ?? '').trim().replace(/^\.\//, '');
  if (!path || path.startsWith('/') || path.split('/').includes('..')) return '';
  return /^(core|features)\//.test(path) ? `e2e/scout/${path}` : path;
}

/** A committed flow's spec: under core or features, never a seed, the harness or a production probe. */
export const isSpec = (path) => /^e2e\/scout\/(core|features)\/.+\.spec\.tsx?$/.test(path) && !/\/(_seed|_support)\//.test(path);
/** A committed flow's seed script. */
export const isSeed = (path) => /^e2e\/scout\/(core|features)\/_seed\/[^/]+\.(mjs|ts)$/.test(path);

/**
 * What the agent wrote in corrections.json, kept to the shape the run and HQ read: one entry per flow,
 * with a decision HQ knows. Anything malformed is dropped rather than guessed at.
 */
export function cleanCorrections(raw) {
  const out = [];
  for (const c of Array.isArray(raw) ? raw : []) {
    if (!c || typeof c !== 'object') continue;
    const flow = text(c.flow, 300);
    const path = repoPath(c.path ?? c.file);
    if (!flow || !path || !DECISIONS.includes(c.decision) || out.some((o) => o.flow === flow)) continue;
    const seed = repoPath(c.seed);
    out.push({ flow, path, decision: c.decision, was: text(c.was, 400), now: c.decision === 'intended' ? text(c.now, 400) : '', why: text(c.why, 600), ...(seed ? { seed } : {}) });
    if (out.length >= 20) break;
  }
  return out;
}

/**
 * The flows HQ says are intended (`SCOUT_INTENDED`, JSON): a person pressed "This is intended" on them, or
 * on a release a mission aboard already corrected them. `by` is who said so; `note` their words; `was`,
 * `now` and `why` the correction a mission made, when there was one.
 */
export function cleanAsked(raw) {
  let list = raw;
  if (typeof raw === 'string') {
    try {
      list = JSON.parse(raw || '[]');
    } catch {
      return [];
    }
  }
  const out = [];
  for (const a of Array.isArray(list) ? list : []) {
    if (!a || typeof a !== 'object') continue;
    const flow = text(a.flow, 300);
    if (!flow || out.some((o) => o.flow === flow)) continue;
    const path = repoPath(a.path ?? a.file);
    out.push({ flow, by: text(a.by, 120) || 'a person', note: text(a.note, 1000), ...(path ? { path } : {}), ...(a.was ? { was: text(a.was, 400) } : {}), ...(a.now ? { now: text(a.now, 400) } : {}), ...(a.why ? { why: text(a.why, 600) } : {}) });
    if (out.length >= 10) break;
  }
  return out;
}

/** A source without its comments, so a check that was commented out counts as a check that is gone. */
const code = (source) => String(source).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');
const count = (source, pattern) => (source.match(pattern) || []).length;

/** What a spec holds that a correction may not take away: its tests and its checks; and what it may not add: skips and `.only`. */
export function measure(source) {
  const s = code(source);
  return {
    tests: count(s, /\btest\s*\(/g) + count(s, /\btest\.only\s*\(/g),
    checks: count(s, /\bexpect(?:\.soft|\.poll)?\s*\(/g),
    soft: count(s, /\bexpect\.soft\s*\(/g),
    skips: count(s, /\.(?:skip|fixme|fail)\s*\(/g),
    only: count(s, /\.only\s*\(/g),
  };
}

const hasTitle = (source, title) => [`'${title}'`, `"${title}"`, `\`${title}\``, `'${title.replace(/'/g, "\\'")}'`].some((q) => source.includes(q));

/**
 * Why a corrected spec is refused, or '' when it may stand. `before` is the spec as the run laid it out
 * (null: there was none), `after` as the agent left it (null: deleted). A correction rewrites what a flow
 * asserts; it never removes the flow, skips it, narrows the run to it or leaves it checking less.
 */
export function guard(before, after, flow) {
  if (before == null) return 'there was no such committed spec to correct';
  if (after == null) return 'the spec was deleted';
  if (after === before) return 'the spec was not changed';
  const title = String(flow).split(' › ').pop().trim();
  if (title && !hasTitle(after, title)) return `the test "${title}" is no longer in the spec (a corrected flow keeps its title)`;
  const b = measure(before);
  const a = measure(after);
  if (a.tests < b.tests) return `it has ${a.tests} test${a.tests === 1 ? '' : 's'} where it had ${b.tests}`;
  if (a.skips > b.skips) return 'it skips a test that ran before (test.skip, test.fixme or test.fail)';
  if (a.only > b.only) return 'it narrows the run with .only';
  if (a.checks < b.checks) return `it has ${a.checks} check${a.checks === 1 ? '' : 's'} (expect) where it had ${b.checks}`;
  if (a.soft > b.soft) return 'it turns a check into expect.soft, which no longer fails the flow';
  return '';
}

/**
 * Checks every declared correction against the copies the run started from. `read(path)` answers with a
 * file's text now, `readBase(path)` with its text before the agent (null when there is none). Answers
 * with the checked list (a refused correction says why), the files the recorded run keeps as the agent
 * left them, and the files to put back. A flow in `asked` carries who said it was intended.
 */
export function settle({ corrections, asked = [], read, readBase }) {
  const keep = [];
  const putBack = [];
  const changed = (path) => read(path) !== readBase(path);
  const out = corrections.map((c) => {
    const said = asked.find((a) => a.flow === c.flow);
    const entry = { ...c, by: said ? said.by : 'scout', ...(said?.note ? { note: said.note } : {}) };
    const files = [c.path, ...(c.seed ? [c.seed] : [])];
    if (c.decision !== 'intended') {
      // Judged a regression, or not judged: the spec stands as it was, so the failure does too.
      for (const f of files) if (changed(f)) putBack.push(f);
      const { seed: _seed, ...rest } = entry;
      return rest;
    }
    let refused = !isSpec(c.path) ? `${c.path} is not a committed flow's spec (e2e/scout/core or e2e/scout/features)` : guard(readBase(c.path), read(c.path), c.flow);
    if (!refused && c.seed && !isSeed(c.seed)) refused = `${c.seed} is not a committed flow's seed (core/_seed or features/_seed)`;
    if (refused) {
      for (const f of files) if (changed(f)) putBack.push(f);
      const { seed: _seed, ...rest } = entry;
      return { ...rest, refused };
    }
    keep.push(c.path);
    // A seed listed but left as it was is not part of the correction.
    if (c.seed && changed(c.seed) && read(c.seed) != null) keep.push(c.seed);
    else delete entry.seed;
    return entry;
  });
  return { corrections: out, keep: [...new Set(keep)], putBack: [...new Set(putBack)].filter((f) => !keep.includes(f)) };
}

/**
 * The existing flows that failed in the recorded run and that nobody has judged yet: committed flows (core
 * or kept) the PR doesn't itself add or edit. A flow written for this PR, or a committed spec the PR
 * changes, is the PR's own to get right and is never offered here.
 */
export function candidates(tests, corrections) {
  const judged = new Set(corrections.map((c) => c.flow));
  const out = [];
  for (const t of tests) {
    if (t.status === 'passed' || t.status === 'skipped') continue;
    if (scopeOf(t) === 'pr' || t.inPr || judged.has(t.title) || out.some((o) => o.flow === t.title)) continue;
    out.push({ flow: t.title, path: repoPath(t.file), error: String(t.error || '').slice(0, 400) });
  }
  return out.slice(0, 10);
}

/**
 * The checked corrections as the evidence carries them to HQ: each says whether its flow passed in the
 * recorded run (`passed`), which is what lets HQ commit the corrected spec. A flow nobody ran isn't passed.
 */
export function withResults(corrections, tests) {
  return corrections.map((c) => {
    const runs = tests.filter((t) => t.title === c.flow);
    return { ...c, passed: runs.length > 0 && runs.every((t) => t.status === 'passed') };
  });
}

/** The checked list the last `settle` wrote, or none. */
export function loadChecked(out) {
  try {
    const checked = JSON.parse(readFileSync(`${out}/corrections.checked.json`, 'utf8'));
    return Array.isArray(checked?.corrections) ? checked.corrections : [];
  } catch {
    return [];
  }
}

function filesUnder(dir, root = dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? filesUnder(join(dir, e.name), root) : [join(dir, e.name).slice(root.length + 1)]));
}

function main() {
  const out = process.env.SCOUT_OUT || 'scout-out';
  const [cmd, dir] = process.argv.slice(2);
  const readAt = (root) => (path) => (path && existsSync(join(root, path)) ? readFileSync(join(root, path), 'utf8') : null);
  mkdirSync(out, { recursive: true });

  if (cmd === 'snapshot') {
    if (!dir) throw new Error('usage: corrections.mjs snapshot <dir>');
    rmSync(dir, { recursive: true, force: true });
    for (const suite of SUITES) if (existsSync(suite)) cpSync(suite, join(dir, suite), { recursive: true });
    mkdirSync(dir, { recursive: true });
    return;
  }

  if (cmd === 'asked') {
    const asked = cleanAsked(process.env.SCOUT_INTENDED || '[]');
    if (asked.length) writeFileSync(`${out}/intended.json`, `${JSON.stringify(asked, null, 2)}\n`);
    else rmSync(`${out}/intended.json`, { force: true });
    console.log(asked.length);
    return;
  }

  if (cmd === 'settle') {
    if (!dir || !existsSync(dir)) throw new Error('usage: corrections.mjs settle <dir> (the snapshot taken before the agent)');
    let declared = [];
    try {
      declared = existsSync(`${out}/corrections.json`) ? cleanCorrections(JSON.parse(readFileSync(`${out}/corrections.json`, 'utf8'))) : [];
    } catch {
      console.log('::warning::[Scout] corrections.json is not valid JSON: no correction is taken from it, and every committed spec is put back as it was');
    }
    // A second pass adds to the file; a correction an earlier pass made and this one left out still stands.
    // Its corrections are checked again (this pass may have touched the spec); what it refused or left failed is carried as it was said.
    const carried = loadChecked(out).filter((c) => !declared.some((d) => d.flow === c.flow));
    const stands = (c) => c.decision === 'intended' && !c.refused;
    const earlier = carried.filter(stands).map(({ by: _by, note: _note, passed: _passed, ...c }) => c);
    const asked = existsSync(`${out}/intended.json`) ? cleanAsked(readFileSync(`${out}/intended.json`, 'utf8')) : [];
    const result = settle({ corrections: [...earlier, ...declared], asked, read: readAt('.'), readBase: readAt(dir) });
    result.corrections.unshift(...carried.filter((c) => !stands(c)).map(({ passed: _passed, ...c }) => c));
    // A flow a person marked that Scout said nothing about still gets a line: HQ shows why it wasn't corrected.
    for (const a of asked) {
      if (result.corrections.some((c) => c.flow === a.flow)) continue;
      result.corrections.push({ flow: a.flow, path: a.path || '', decision: 'cant-tell', was: '', now: '', why: 'Scout left no word on this flow, so its spec was not changed.', by: a.by, ...(a.note ? { note: a.note } : {}) });
    }
    // So does a failed flow Scout was asked to judge (triage.json, from `candidates`) and didn't.
    let waiting = [];
    try {
      waiting = existsSync(`${out}/triage.json`) ? JSON.parse(readFileSync(`${out}/triage.json`, 'utf8')) : [];
    } catch {
      waiting = [];
    }
    for (const w of Array.isArray(waiting) ? waiting : []) {
      if (!w?.flow || result.corrections.some((c) => c.flow === w.flow)) continue;
      result.corrections.push({ flow: String(w.flow), path: repoPath(w.path), decision: 'cant-tell', was: '', now: '', why: 'Scout gave no decision on this flow, so it stays failed.', by: 'scout' });
    }
    // A kept flow changed with no correction declared for it goes back: nothing would commit the change,
    // so the flow would pass here and fail on the release. Not on a person's own adjustment (SCOUT_ADJUST),
    // which asks for exactly that change. Core specs are put back by pieces.sh, which reads the keep list.
    const undeclared = process.env.SCOUT_ADJUST ? [] : filesUnder(join(dir, 'e2e/scout/features')).map((f) => `e2e/scout/features/${f}`).filter((f) => !result.keep.includes(f) && readAt('.')(f) !== readAt(dir)(f));
    for (const f of [...new Set([...result.putBack, ...undeclared])]) {
      // A file the agent added has no earlier copy: pieces.sh takes it out of core; elsewhere it runs as any new spec does.
      if (!existsSync(join(dir, f))) continue;
      mkdirSync(dirname(f), { recursive: true });
      cpSync(join(dir, f), f);
      console.log(`[Scout] Put back ${f}: ${undeclared.includes(f) && !result.putBack.includes(f) ? 'changed with no correction declared for it in corrections.json' : 'its correction was not taken'}`);
    }
    for (const c of result.corrections) {
      if (c.refused) console.log(`::warning::[Scout] Correction refused for "${c.flow}" (${c.path}): ${c.refused}. The spec is back as it was, so the flow fails as before.`);
      else if (c.decision === 'intended') console.log(`[Scout] Corrected "${c.flow}" (${c.path}): ${c.why || 'no reason given'}`);
      else console.log(`[Scout] "${c.flow}" stays failed (${c.decision === 'regression' ? 'a regression' : "couldn't tell"}): ${c.why || 'no reason given'}`);
    }
    writeFileSync(`${out}/corrections.checked.json`, `${JSON.stringify({ corrections: result.corrections }, null, 2)}\n`);
    writeFileSync(`${out}/corrections.keep`, result.keep.length ? `${result.keep.join('\n')}\n` : '');
    return;
  }

  if (cmd === 'candidates') {
    const list = candidates(loadTests(out) ?? [], loadChecked(out));
    if (list.length) writeFileSync(`${out}/triage.json`, `${JSON.stringify(list, null, 2)}\n`);
    else rmSync(`${out}/triage.json`, { force: true });
    console.log(list.length);
    return;
  }

  throw new Error('usage: corrections.mjs snapshot <dir> | asked | settle <dir> | candidates');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(`[Scout] ${error.message}`);
    process.exit(1);
  }
}
