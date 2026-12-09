#!/usr/bin/env node
// A defined agent's questions for the owner, as it wrote them in agent-out/decisions.json, made into the
// text the run sends Agent HQ as the report's `decisions`. HQ shows questions in the agreed shape as
// multiple choice, the agent's pick chosen to start with; any other text it shows as written, in a box the
// owner answers by typing. So the shape is checked here with HQ's own rules (lib/missions/questions.ts
// there), and the agent can check its file before it finishes.
//
//   node .crew/scripts/agents/decisions.mjs [dir]         # prints what to send; warnings on stderr
//   node .crew/scripts/agents/decisions.mjs check [file]  # for the agent: says ok, or what to fix (exit 1)
//
// Sent as JSON only when HQ will take it. Otherwise the owner still gets the questions, as plain text:
// agent-out/decisions.md when the agent wrote one (the format before this one), else the JSON's questions
// written out as a numbered list.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

/** HQ's limits. Text past a length is cut there, so here it is a warning; the counts and ids are refused. */
export const LIMITS = { questions: 5, minOptions: 2, maxOptions: 4, question: 200, context: 600, label: 120, detail: 600, json: 16000, text: 3000 };
const ID = /^[A-Za-z0-9_-]{1,40}$/;

const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
// Cut, then trimmed again: HQ trims what it is sent, and a cut can leave a space at the end.
const clip = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max).trimEnd() : '');

/** Every answer picking this option settles, following each `needs` on to the next; null when they disagree. */
function settles(questions, q, o) {
  const out = { [q.id]: o.id };
  const todo = [o];
  for (let next = todo.pop(); next; next = todo.pop()) {
    for (const [qid, oid] of Object.entries(next.needs ?? {})) {
      if (out[qid] !== undefined) {
        if (out[qid] !== oid) return null;
        continue;
      }
      out[qid] = oid;
      todo.push(questions.find((x) => x.id === qid).options.find((x) => x.id === oid));
    }
  }
  return out;
}

/**
 * The questions as HQ will keep them (text trimmed and cut to its limits, unknown fields dropped), or null
 * with every reason HQ would refuse them. `warnings` are things HQ accepts but changes.
 */
export function checkQuestions(raw) {
  const errors = [];
  const warnings = [];
  const fail = (...more) => ({ questions: null, errors: [...errors, ...more], warnings });
  let data;
  try {
    data = JSON.parse(raw);
  } catch (e) {
    return fail(`It isn't valid JSON: ${e.message}`);
  }
  const list = isObject(data) ? data.questions : null;
  if (!Array.isArray(list)) return fail('The file must be an object with a "questions" array.');
  if (list.length < 1 || list.length > LIMITS.questions) return fail(`It has ${list.length} questions; there must be 1 to ${LIMITS.questions}. Ask only what is the owner's to decide.`);
  const long = (where, v, max) => {
    if (typeof v === 'string' && v.trim().length > max) warnings.push(`${where} is ${v.trim().length} characters; HQ cuts it at ${max}.`);
  };
  const questions = [];
  list.forEach((q, i) => {
    const at = `Question ${i + 1}`;
    if (!isObject(q)) return errors.push(`${at} must be an object.`);
    if (typeof q.id !== 'string' || !ID.test(q.id)) errors.push(`${at} needs an "id" of 1 to 40 letters, digits, - or _.`);
    else if (questions.some((x) => x.id === q.id)) errors.push(`${at} repeats the id "${q.id}".`);
    const question = clip(q.question, LIMITS.question);
    if (!question) errors.push(`${at} needs a "question".`);
    long(`${at}'s question`, q.question, LIMITS.question);
    long(`${at}'s context`, q.context, LIMITS.context);
    const options = [];
    if (!Array.isArray(q.options) || q.options.length < LIMITS.minOptions || q.options.length > LIMITS.maxOptions) {
      errors.push(`${at} needs ${LIMITS.minOptions} to ${LIMITS.maxOptions} "options"${Array.isArray(q.options) ? `; it has ${q.options.length}` : ''}.`);
    } else {
      q.options.forEach((o, j) => {
        const oat = `${at}, option ${j + 1}`;
        if (!isObject(o)) return errors.push(`${oat} must be an object.`);
        if (typeof o.id !== 'string' || !ID.test(o.id)) errors.push(`${oat} needs an "id" of 1 to 40 letters, digits, - or _ (A, B, C… reads best).`);
        else if (options.some((x) => x.id === o.id)) errors.push(`${oat} repeats the id "${o.id}".`);
        const label = clip(o.label, LIMITS.label);
        if (!label) errors.push(`${oat} needs a "label".`);
        long(`${oat}'s label`, o.label, LIMITS.label);
        long(`${oat}'s detail`, o.detail, LIMITS.detail);
        if (o.recommended !== undefined && typeof o.recommended !== 'boolean') errors.push(`${oat}: "recommended" must be true or false.`);
        const needs = o.needs === undefined || o.needs === null ? {} : o.needs;
        if (!isObject(needs) || Object.values(needs).some((v) => typeof v !== 'string')) errors.push(`${oat}: "needs" must be an object of question id to option id.`);
        options.push({ id: String(o.id), label, detail: clip(o.detail, LIMITS.detail), recommended: o.recommended === true, ...(isObject(needs) && Object.keys(needs).length ? { needs } : {}) });
      });
      const picks = options.filter((o) => o.recommended).length;
      if (picks !== 1) errors.push(`${at} must have exactly one option with "recommended": true (your pick); it has ${picks}.`);
    }
    questions.push({ id: String(q.id), question, context: clip(q.context, LIMITS.context), options });
  });
  if (errors.length) return fail();

  // Every `needs` names another question and one of its options.
  for (const q of questions) {
    for (const o of q.options) {
      for (const [qid, oid] of Object.entries(o.needs ?? {})) {
        const other = questions.find((x) => x.id === qid);
        if (!other || other === q) errors.push(`"${q.id}: ${o.id}" needs "${qid}", which ${other ? 'is its own question' : "isn't a question here"}.`);
        else if (!other.options.some((x) => x.id === oid)) errors.push(`"${q.id}: ${o.id}" needs "${qid}: ${oid}", and question "${qid}" has no option "${oid}".`);
      }
    }
  }
  if (errors.length) return fail();
  // No pick, and no two picks the owner can make together, may need one question answered two ways: the
  // owner could never satisfy them.
  const settled = new Map(questions.flatMap((q) => q.options.map((o) => [o, settles(questions, q, o)])));
  questions.forEach((qa, ia) => {
    for (const oa of qa.options) {
      const a = settled.get(oa);
      if (!a) {
        errors.push(`What "${qa.id}: ${oa.id}" needs contradicts itself.`);
        continue;
      }
      for (const qb of questions.slice(ia + 1)) {
        for (const ob of qb.options) {
          const b = settled.get(ob);
          if (!b) continue;
          // One rules the other out: they are never picked together.
          if ((a[qb.id] ?? ob.id) !== ob.id || (b[qa.id] ?? oa.id) !== oa.id) continue;
          const clash = Object.keys(b).find((qid) => qid in a && a[qid] !== b[qid]);
          if (clash) errors.push(`"${qa.id}: ${oa.id}" and "${qb.id}: ${ob.id}" can be picked together but need "${clash}" answered two ways.`);
        }
      }
    }
  });
  if (errors.length) return fail();
  // What the owner sees chosen to start with: your picks, with each pick's `needs` applied. They must settle,
  // or Approve would be shut before the owner has touched anything. A pick of yours that another one
  // overrides is taken (HQ shows the needed answer), and worth fixing: it isn't what you recommended.
  const chosen = (q, picks) => q.options.find((o) => o.id === picks[q.id]);
  const picks = Object.fromEntries(questions.map((q) => [q.id, q.options.find((o) => o.recommended).id]));
  for (let pass = 0, changed = true; changed && pass <= questions.length; pass++) {
    changed = false;
    for (const q of questions) {
      for (const [qid, oid] of Object.entries(chosen(q, picks)?.needs ?? {})) {
        if (picks[qid] !== oid) {
          picks[qid] = oid;
          changed = true;
        }
      }
    }
  }
  for (const q of questions) {
    const forcing = questions.find((x) => chosen(x, picks)?.needs?.[q.id]);
    const forced = forcing && chosen(forcing, picks).needs[q.id];
    if (forced && picks[q.id] !== forced) errors.push(`Your picks can't all hold: "${forcing.id}: ${picks[forcing.id]}" needs "${q.id}: ${forced}", and another pick of yours needs "${q.id}: ${picks[q.id]}".`);
    const own = q.options.find((o) => o.recommended).id;
    if (picks[q.id] !== own) warnings.push(`You recommend "${q.id}: ${own}", but another pick of yours needs "${q.id}: ${picks[q.id]}", which is what the owner will see chosen. Make your picks agree.`);
  }
  return errors.length ? fail() : { questions, errors, warnings };
}

/** Questions as a numbered list, for an owner who gets them as plain text. Takes whatever of the shape is there. */
export function asText(data) {
  const list = isObject(data) && Array.isArray(data.questions) ? data.questions.filter(isObject) : [];
  const lines = [];
  list.forEach((q, i) => {
    lines.push(`${i + 1}. ${clip(q.question, LIMITS.question) || '(no question written)'}`);
    if (clip(q.context, LIMITS.context)) lines.push(`   ${clip(q.context, LIMITS.context)}`);
    for (const o of Array.isArray(q.options) ? q.options.filter(isObject) : []) {
      const id = typeof o.id === 'string' && o.id.length === 1 ? `${o.id}. ` : '';
      lines.push(`   - ${id}${clip(o.label, LIMITS.label)}${o.recommended === true ? ' (recommended)' : ''}${clip(o.detail, LIMITS.detail) ? `: ${clip(o.detail, LIMITS.detail)}` : ''}`);
    }
    lines.push('');
  });
  return lines.join('\n').trim();
}

/**
 * What the run sends as `decisions`, from the two files' contents (null when a file isn't there or is
 * empty): the questions as compact JSON when HQ will take them, else plain text. `warnings` say what was
 * passed over, for the run's log.
 */
export function decisionsText({ json = null, md = null }) {
  const has = (v) => typeof v === 'string' && v.trim() !== '';
  const text = (v) => v.trim().slice(0, LIMITS.text);
  const fromMd = (warnings) => ({ text: has(md) ? text(md) : '', format: has(md) ? 'text' : 'none', warnings });
  if (!has(json)) return fromMd([]);
  // An empty list is "nothing to ask", written out: sending it would make the mission wait for no question.
  try {
    const data = JSON.parse(json);
    if (isObject(data) && Array.isArray(data.questions) && data.questions.length === 0) return fromMd(['decisions.json has no questions in it: taken as nothing to ask.']);
  } catch {
    // Not JSON: handled below.
  }
  const { questions, errors, warnings } = checkQuestions(json);
  if (questions) {
    const compact = JSON.stringify({ questions });
    if (compact.length <= LIMITS.json) {
      return { text: compact, format: 'json', warnings: [...warnings, ...(has(md) ? ['Both decisions.json and decisions.md were written: sent the JSON, left the Markdown out.'] : [])] };
    }
    errors.push(`It is ${compact.length} characters as compact JSON; HQ takes ${LIMITS.json}.`);
  }
  const why = `decisions.json isn't in the shape HQ shows as multiple choice, so the owner gets plain text. ${errors.join(' ')}`;
  if (has(md)) return { text: text(md), format: 'text', warnings: [why, 'Sent decisions.md.'] };
  let written = '';
  try {
    written = asText(JSON.parse(json));
  } catch {
    // Not JSON at all: the owner reads what the agent wrote.
  }
  return { text: text(written || json), format: 'text', warnings: [why] };
}

const read = (file) => (existsSync(file) ? readFileSync(file, 'utf8') : null);

function main(argv) {
  if (argv[0] === 'check') {
    const file = argv[1] ?? 'agent-out/decisions.json';
    const raw = read(file);
    if (raw === null) {
      console.error(`${file} isn't there.`);
      return 1;
    }
    const { questions, errors, warnings } = checkQuestions(raw);
    for (const w of warnings) console.error(`Better: ${w}`);
    if (!questions) {
      for (const e of errors) console.error(`Fix: ${e}`);
      console.error(`${file} is not ready: the owner would get it as plain text. Fix the above and check again.`);
      return 1;
    }
    const size = JSON.stringify({ questions }).length;
    if (size > LIMITS.json) {
      console.error(`Fix: it is ${size} characters as compact JSON; HQ takes ${LIMITS.json}. Shorten the details.`);
      return 1;
    }
    console.log(`ok: ${questions.length} question${questions.length === 1 ? '' : 's'}, shown to the owner as multiple choice.`);
    return 0;
  }
  const dir = argv[0] ?? 'agent-out';
  const { text, warnings } = decisionsText({ json: read(join(dir, 'decisions.json')), md: read(join(dir, 'decisions.md')) });
  for (const w of warnings) console.error(`[Decisions] ${w}`);
  process.stdout.write(text);
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exit(main(process.argv.slice(2)));
