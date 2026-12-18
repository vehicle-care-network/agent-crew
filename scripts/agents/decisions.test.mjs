import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { asText, checkQuestions, decisionsText, LIMITS } from './decisions.mjs';

const SCRIPT = fileURLToPath(new URL('./decisions.mjs', import.meta.url));
const CONTRACT = fileURLToPath(new URL('../../agents/CONTRACT.md', import.meta.url));

const option = (id, label, recommended = false, more = {}) => ({ id, label, detail: `What ${label} means.`, recommended, ...more });
const ROWS = { id: 'rows', question: 'How many rows can one export hold?', context: 'The route must finish inside its time limit.', options: [option('A', 'Up to 50,000', true), option('B', 'Up to 250,000, emailed as a link')] };
const SCOPE = { id: 'scope', question: 'Which orders go in the file?', context: '', options: [option('A', 'Every order that matches the filters', true), option('B', 'Only the page on screen')] };
const json = (...questions) => JSON.stringify({ questions }, null, 2);
const errorsOf = (...questions) => checkQuestions(json(...questions)).errors.join(' ');

test("the contract's own example is in the shape", () => {
  const example = readFileSync(CONTRACT, 'utf8').match(/```json\n([\s\S]*?)\n```/)?.[1];
  assert.ok(example, 'agents/CONTRACT.md has a json example');
  const { questions, errors, warnings } = checkQuestions(example);
  assert.deepEqual(errors, []);
  assert.deepEqual(warnings, []);
  assert.ok(questions.length >= 1);
  assert.ok(questions.some((q) => q.options.some((o) => o.needs)), 'the example shows needs');
});

test('keeps the questions, trimmed, and drops what HQ does not read', () => {
  const { questions, errors } = checkQuestions(json({ ...ROWS, question: `  ${ROWS.question}  `, note: 'x' }, SCOPE));
  assert.deepEqual(errors, []);
  assert.deepEqual(questions, [ROWS, SCOPE]);
});

test('says each thing to fix', () => {
  assert.match(checkQuestions('{ nope').errors[0], /isn't valid JSON/);
  assert.match(checkQuestions('[]').errors[0], /"questions" array/);
  assert.match(checkQuestions(json()).errors[0], /0 questions/);
  assert.match(checkQuestions(json(ROWS, ROWS, ROWS, ROWS, ROWS, ROWS)).errors[0], /6 questions/);
  assert.match(errorsOf(ROWS, { ...SCOPE, id: 'rows' }), /Question 2 repeats the id "rows"/);
  assert.match(errorsOf({ ...ROWS, id: 'how many' }), /Question 1 needs an "id"/);
  assert.match(errorsOf({ ...ROWS, question: ' ' }), /Question 1 needs a "question"/);
  assert.match(errorsOf({ ...ROWS, options: [option('A', 'Only one', true)] }), /needs 2 to 4 "options"; it has 1/);
  assert.match(errorsOf({ ...ROWS, options: [option('A', 'One', true), option('A', 'Two')] }), /option 2 repeats the id "A"/);
  assert.match(errorsOf({ ...ROWS, options: [option('A', 'One', true), option('B', '')] }), /option 2 needs a "label"/);
  assert.match(errorsOf({ ...ROWS, options: [option('A', 'One'), option('B', 'Two')] }), /exactly one option with "recommended": true \(your pick\); it has 0/);
  assert.match(errorsOf({ ...ROWS, options: [option('A', 'One', true), option('B', 'Two', true)] }), /it has 2/);
  assert.match(errorsOf({ ...ROWS, options: [option('A', 'One', 'yes'), option('B', 'Two')] }), /"recommended" must be true or false/);
});

test('text past a limit is a warning: HQ cuts it', () => {
  const { questions, warnings } = checkQuestions(json({ ...ROWS, options: [option('A', 'x'.repeat(LIMITS.label + 5), true), option('B', 'Two')] }));
  assert.equal(questions[0].options[0].label.length, LIMITS.label);
  assert.match(warnings[0], /option 1's label is 125 characters; HQ cuts it at 120/);
});

test('needs must name another question and option, and hold together', () => {
  const needs = (n, recommended = false) => option('B', 'Emailed as a link', recommended, { needs: n });
  const rows = (n, recommended) => ({ ...ROWS, options: [option('A', 'Up to 50,000', !recommended), needs(n, recommended)] });
  assert.deepEqual(checkQuestions(json(rows({ scope: 'A' }), SCOPE)).errors, []);
  assert.deepEqual(checkQuestions(json(rows({ scope: 'A' }), SCOPE)).questions[0].options[1].needs, { scope: 'A' });
  // null and {} are "no needs", and are left out of what is sent.
  assert.equal('needs' in checkQuestions(json(rows(null), SCOPE)).questions[0].options[1], false);
  assert.equal('needs' in checkQuestions(json(rows({}), SCOPE)).questions[0].options[1], false);
  assert.match(errorsOf(rows({ nowhere: 'A' }), SCOPE), /needs "nowhere", which isn't a question here/);
  assert.match(errorsOf(rows({ rows: 'A' }), SCOPE), /which is its own question/);
  assert.match(errorsOf(rows({ scope: 'Z' }), SCOPE), /question "scope" has no option "Z"/);
  assert.match(errorsOf(rows(['scope']), SCOPE), /"needs" must be an object/);
  // The agent's own picks disagree: rows B (its pick) needs scope B, and it recommends scope A. HQ takes
  // that and shows scope B chosen, so it is sent, with a word to the agent.
  const own = checkQuestions(json(rows({ scope: 'B' }, true), SCOPE));
  assert.deepEqual(own.errors, []);
  assert.match(own.warnings[0], /You recommend "scope: A", but another pick of yours needs "scope: B"/);
  assert.equal(decisionsText({ json: json(rows({ scope: 'B' }, true), SCOPE) }).format, 'json');
  // Two picks that can be made together and need a third question answered two ways.
  const third = { id: 'format', question: 'Which format?', context: '', options: [option('A', 'CSV', true), option('B', 'Excel')] };
  const scope = { ...SCOPE, options: [SCOPE.options[0], option('B', 'Only the page on screen', false, { needs: { format: 'B' } })] };
  assert.match(errorsOf(rows({ format: 'A' }), scope, third), /"rows: B" and "scope: B" can be picked together but need "format" answered two ways/);
});

test('sends compact JSON when HQ will take it', () => {
  const out = decisionsText({ json: json(ROWS, SCOPE) });
  assert.equal(out.format, 'json');
  assert.deepEqual(JSON.parse(out.text), { questions: [ROWS, SCOPE] });
  assert.equal(out.text.includes('\n'), false);
  assert.deepEqual(out.warnings, []);
  assert.match(decisionsText({ json: json(ROWS), md: '1. Old style' }).warnings[0], /sent the JSON/);
});

test('otherwise the owner still gets the questions, as text', () => {
  assert.deepEqual(decisionsText({}), { text: '', format: 'none', warnings: [] });
  assert.deepEqual(decisionsText({ json: '  ', md: '\n' }), { text: '', format: 'none', warnings: [] });
  // An empty list is nothing to ask: the mission must not wait on it.
  assert.deepEqual(decisionsText({ json: '{ "questions": [] }' }), { text: '', format: 'none', warnings: ['decisions.json has no questions in it: taken as nothing to ask.'] });
  assert.equal(decisionsText({ json: '{"questions":[]}', md: '1. Which one?' }).text, '1. Which one?');
  // An agent that still writes Markdown: sent as it was, cut at the old length.
  assert.equal(decisionsText({ md: `1. Which one?\n${'x'.repeat(5000)}` }).text.length, LIMITS.text);
  // Broken JSON beside Markdown: the Markdown.
  const both = decisionsText({ json: '{ nope', md: '1. Which one?' });
  assert.equal(both.text, '1. Which one?');
  assert.match(both.warnings[0], /plain text/);
  // JSON that parses and is out of shape: written out as a list.
  const bad = decisionsText({ json: json({ ...ROWS, options: [option('A', 'Up to 50,000', true), option('B', 'More', true)] }) });
  assert.equal(bad.format, 'text');
  assert.equal(bad.text, '1. How many rows can one export hold?\n   The route must finish inside its time limit.\n   - A. Up to 50,000 (recommended): What Up to 50,000 means.\n   - B. More (recommended): What More means.');
  // Not JSON and nothing else: what the agent wrote.
  assert.equal(decisionsText({ json: 'Should I?' }).text, 'Should I?');
  // In shape and too long for HQ: text, with the reason.
  const detail = 'd'.repeat(LIMITS.detail);
  const big = Array.from({ length: 5 }, (_, i) => ({ id: `q${i}`, question: 'q'.repeat(LIMITS.question), context: 'c'.repeat(LIMITS.context), options: ['A', 'B', 'C', 'D'].map((id) => ({ id, label: 'l'.repeat(LIMITS.label), detail, recommended: id === 'A' })) }));
  const long = decisionsText({ json: JSON.stringify({ questions: big }) });
  assert.equal(long.format, 'text');
  assert.match(long.warnings[0], /HQ takes 16000/);
  assert.ok(long.text.length <= LIMITS.text);
});

test('asText takes whatever of the shape is there', () => {
  assert.equal(asText(null), '');
  assert.equal(asText({ questions: [{ question: 'Why?' }, 'x', { options: [{ label: 'Yes' }] }] }), '1. Why?\n\n2. (no question written)\n   - Yes');
});

test('on the command line', () => {
  const dir = mkdtempSync(join(tmpdir(), 'decisions-'));
  const run = (...args) => spawnSync('node', [SCRIPT, ...args], { encoding: 'utf8' });
  // Nothing asked: nothing sent.
  assert.deepEqual([run(dir).status, run(dir).stdout], [0, '']);
  assert.equal(run('check', join(dir, 'decisions.json')).status, 1);
  writeFileSync(join(dir, 'decisions.json'), json(ROWS, SCOPE));
  assert.deepEqual(JSON.parse(run(dir).stdout), { questions: [ROWS, SCOPE] });
  const ok = run('check', join(dir, 'decisions.json'));
  assert.equal(ok.status, 0);
  assert.match(ok.stdout, /^ok: 2 questions/);
  writeFileSync(join(dir, 'decisions.json'), json({ ...ROWS, options: [option('A', 'One'), option('B', 'Two')] }));
  const bad = run('check', join(dir, 'decisions.json'));
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /Fix: Question 1 must have exactly one option/);
  const sent = run(dir);
  assert.equal(sent.status, 0);
  assert.match(sent.stdout, /^1\. How many rows/);
  assert.match(sent.stderr, /\[Decisions\] decisions\.json isn't in the shape/);
});
