#!/usr/bin/env node
// The choices a defined agent left the owner in Nova's draft (agents/DRAFT.md): alternatives for a piece
// of the draft, such as a heading's words, that the owner switches between in Agent HQ's mock viewer. The
// agent writes them to agent-out/choices.json and marks each element in agent-out/mock.html with
// data-choice="<id>". This checks the file against the draft with HQ's own rules (lib/missions/draftChoices.ts
// there), so the agent can fix it before it finishes, and makes what the run sends HQ.
//
//   node .crew/scripts/agents/choices.mjs [dir]         # prints {"choices":[…]} to send, or nothing; why on stderr
//   node .crew/scripts/agents/choices.mjs check [dir]   # for the agent: says ok, or what to fix (exit 1)
//
// Choices that aren't in the shape are left out whole: the owner then sees the draft with the agent's
// words and nothing to pick, which is still a draft they can approve.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

/** HQ's limits. */
export const LIMITS = { choices: 8, minOptions: 2, maxOptions: 4, where: 80, text: 300, why: 200 };
const ID = /^[a-z][a-z0-9-]{1,29}$/;
const OPTION_IDS = ['A', 'B', 'C', 'D'];

const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const one = (v) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '');
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', hellip: '…', mdash: '—', ndash: '–' };
const decode = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, e) => (e[0] === '#' ? String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : (ENTITIES[e] ?? whole)));

/** What the draft shows in the elements marked with this id: the text of each that holds plain text only. */
export function shownIn(html, id) {
  const marked = new RegExp(`<([a-zA-Z][\\w-]*)\\b[^>]*\\bdata-choice\\s*=\\s*(["'])${id}\\2[^>]*>`, 'g');
  const found = { count: 0, texts: [] };
  for (let m = marked.exec(html); m; m = marked.exec(html)) {
    found.count += 1;
    const rest = html.slice(m.index + m[0].length);
    const end = rest.search(new RegExp(`</${m[1]}\\s*>`, 'i'));
    if (end < 0) continue;
    const inner = rest.slice(0, end);
    // Text built by the draft's script (a template with ${…}, or strings joined with +) can't be compared
    // here. A plain $ or + is copy ("$29 a month", "2+ bays") and is.
    if (!/<|\$\{|`|['"]\s*\+|\+\s*['"]/.test(inner)) found.texts.push(one(decode(inner)));
  }
  return found;
}

/**
 * Reads choices.json's text. `choices`: the list as HQ takes it (empty when anything is wrong). `errors`:
 * what makes HQ refuse it. `warnings`: what it would cut. With the draft's HTML, also checks its marks.
 */
export function checkChoices(raw, html = null) {
  const errors = [];
  const warnings = [];
  let data;
  try {
    data = JSON.parse(raw);
  } catch (e) {
    return { choices: [], errors: [`choices.json is not JSON: ${e.message}`], warnings };
  }
  const list = isObject(data) ? data.choices : null;
  if (!Array.isArray(list)) return { choices: [], errors: ['choices.json must be an object with a "choices" list'], warnings };
  if (list.length > LIMITS.choices) errors.push(`${list.length} choices: at most ${LIMITS.choices}. Keep the ones where the alternatives really differ, and decide the rest`);
  const seen = new Set();
  const choices = [];
  list.forEach((c, i) => {
    const at = `choices[${i}]`;
    if (!isObject(c)) return void errors.push(`${at} must be an object`);
    const id = typeof c.id === 'string' ? c.id : '';
    const name = id ? `"${id}"` : at;
    if (!ID.test(id)) errors.push(`${at}: "id" must be 2 to 30 lowercase letters, digits or -, starting with a letter`);
    else if (seen.has(id)) errors.push(`${name}: another choice has this id`);
    seen.add(id);
    const where = one(c.where);
    if (!where) errors.push(`${name}: "where" is required: which element this is, in the owner's words`);
    else if (where.length > LIMITS.where) warnings.push(`${name}: "where" is ${where.length} characters; HQ cuts it at ${LIMITS.where}`);
    const options = Array.isArray(c.options) ? c.options : [];
    if (options.length < LIMITS.minOptions || options.length > LIMITS.maxOptions) errors.push(`${name}: ${options.length} options; a choice has ${LIMITS.minOptions} to ${LIMITS.maxOptions}`);
    const out = [];
    options.forEach((o, j) => {
      const oat = `${name} option ${j + 1}`;
      if (!isObject(o)) return void errors.push(`${oat} must be an object`);
      if (o.id !== OPTION_IDS[j]) errors.push(`${oat}: "id" must be "${OPTION_IDS[j] ?? '?'}" (options are A, B, C, D in order)`);
      const text = typeof o.text === 'string' ? o.text.trim() : '';
      if (!text) errors.push(`${oat}: "text" is required: exactly what the element shows`);
      else if (/[\r\n]/.test(text)) errors.push(`${oat}: "text" must be on one line`);
      else if (text.length > LIMITS.text) errors.push(`${oat}: "text" is ${text.length} characters; at most ${LIMITS.text}`);
      const why = one(o.why);
      if (why.length > LIMITS.why) warnings.push(`${oat}: "why" is ${why.length} characters; HQ cuts it at ${LIMITS.why}`);
      if (typeof o.recommended !== 'boolean') errors.push(`${oat}: "recommended" must be true or false`);
      out.push({ id: String(o.id ?? ''), text, why: why.slice(0, LIMITS.why), recommended: o.recommended === true });
    });
    const picks = out.filter((o) => o.recommended);
    if (out.length && picks.length !== 1) errors.push(`${name}: ${picks.length} options are recommended; exactly one must be`);
    if (new Set(out.map((o) => o.text)).size !== out.length) errors.push(`${name}: two options have the same text`);
    if (html !== null && ID.test(id)) {
      const shown = shownIn(html, id);
      if (!shown.count) errors.push(`${name}: no element in agent-out/mock.html has data-choice="${id}". Mark the element that holds this text`);
      else if (picks.length === 1) {
        const want = one(picks[0].text);
        const other = shown.texts.find((t) => t !== want);
        if (other !== undefined) errors.push(`${name}: the draft shows "${other.slice(0, 80)}" there, and your recommended text is "${want.slice(0, 80)}". The draft must show the recommended one`);
      }
    }
    choices.push({ id, where: where.slice(0, LIMITS.where), options: out });
  });
  return { choices: errors.length ? [] : choices, errors, warnings };
}

function main(argv) {
  const check = argv[0] === 'check';
  const dir = (check ? argv[1] : argv[0]) || 'agent-out';
  const file = join(dir, 'choices.json');
  const mock = join(dir, 'mock.html');
  if (!existsSync(file)) {
    if (check) console.log('ok (no choices.json: the draft has nothing for the owner to pick)');
    return 0;
  }
  const { choices, errors, warnings } = checkChoices(readFileSync(file, 'utf8'), existsSync(mock) ? readFileSync(mock, 'utf8') : null);
  if (check) {
    for (const w of warnings) console.log(`warning: ${w}`);
    for (const e of errors) console.log(`fix: ${e}`);
    if (!errors.length) console.log('ok');
    return errors.length ? 1 : 0;
  }
  for (const e of errors) console.error(`[Choices] ${e}`);
  if (errors.length) console.error('[Choices] Leaving the choices out: the owner gets the draft with nothing to pick');
  else if (choices.length) process.stdout.write(JSON.stringify({ choices }));
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exit(main(process.argv.slice(2)));
