import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkChoices, LIMITS, shownIn } from './choices.mjs';

const SCRIPT = fileURLToPath(new URL('./choices.mjs', import.meta.url));
const DRAFT = fileURLToPath(new URL('../../agents/DRAFT.md', import.meta.url));

const option = (id, text, recommended = false) => ({ id, text, why: `Why ${id}.`, recommended });
const HEADING = { id: 'plans-heading', where: 'Plans page, main heading', options: [option('A', 'Pick the plan that fits your shop', true), option('B', 'Plans and prices')] };
const BUTTON = { id: 'buy', where: 'Plan card, button', options: [option('A', 'Start the Pro plan', true), option('B', 'Choose Pro'), option('C', 'Go Pro')] };
const json = (...choices) => JSON.stringify({ choices });
const MOCK = '<h1 class="t" data-choice="plans-heading">Pick the plan that fits your shop</h1><button data-choice="buy">Start the Pro plan</button>';
const errorsOf = (choices, html = null) => checkChoices(json(...choices), html).errors.join(' ');

test("the draft rules' own example is in the shape", () => {
  const example = readFileSync(DRAFT, 'utf8').match(/```json\n([\s\S]*?)\n```/)?.[1];
  assert.ok(example, 'agents/DRAFT.md has a json example');
  const { choices, errors, warnings } = checkChoices(example);
  assert.deepEqual(errors, []);
  assert.deepEqual(warnings, []);
  assert.equal(choices.length, 1);
});

test('good choices come back as HQ takes them', () => {
  const { choices, errors } = checkChoices(json(HEADING, BUTTON), MOCK);
  assert.deepEqual(errors, []);
  assert.deepEqual(choices.map((c) => [c.id, c.options.map((o) => o.id).join(''), c.options.find((o) => o.recommended).text]), [
    ['plans-heading', 'AB', 'Pick the plan that fits your shop'],
    ['buy', 'ABC', 'Start the Pro plan'],
  ]);
});

test('what is wrong is named, and nothing is sent', () => {
  assert.match(checkChoices('{nope').errors[0], /not JSON/);
  assert.match(checkChoices('[]').errors[0], /"choices" list/);
  assert.match(errorsOf([{ ...HEADING, id: 'Plans Heading' }]), /lowercase letters/);
  assert.match(errorsOf([HEADING, HEADING]), /another choice has this id/);
  assert.match(errorsOf([{ ...HEADING, where: '' }]), /"where" is required/);
  assert.match(errorsOf([{ ...HEADING, options: [option('A', 'Only one', true)] }]), /1 options; a choice has 2 to 4/);
  assert.match(errorsOf([{ ...HEADING, options: [option('A', 'One', true), option('C', 'Two')] }]), /"id" must be "B"/);
  assert.match(errorsOf([{ ...HEADING, options: [option('A', 'One', true), option('B', 'Two', true)] }]), /2 options are recommended/);
  assert.match(errorsOf([{ ...HEADING, options: [option('A', 'One'), option('B', 'Two')] }]), /0 options are recommended/);
  assert.match(errorsOf([{ ...HEADING, options: [option('A', 'Same', true), option('B', 'Same')] }]), /same text/);
  assert.match(errorsOf([{ ...HEADING, options: [option('A', 'Two\nlines', true), option('B', 'Two')] }]), /one line/);
  assert.match(errorsOf([{ ...HEADING, options: [option('A', 'x'.repeat(LIMITS.text + 1), true), option('B', 'Two')] }]), /at most 300/);
  assert.match(errorsOf(Array.from({ length: 9 }, (_, i) => ({ ...HEADING, id: `c${i}x` }))), /at most 8/);
  assert.deepEqual(checkChoices(json({ ...HEADING, where: '' })).choices, []);
});

test('the draft must hold each choice, showing the recommended words', () => {
  assert.match(errorsOf([HEADING], '<h1>Pick the plan that fits your shop</h1>'), /no element in agent-out\/mock.html has data-choice="plans-heading"/);
  assert.match(errorsOf([HEADING], '<h1 data-choice="plans-heading">Plans and prices</h1>'), /The draft must show the recommended one/);
  assert.equal(errorsOf([HEADING], "<h1 data-choice='plans-heading'>\n  Pick the plan that fits\n  your shop\n</h1>"), '');
  assert.equal(errorsOf([{ ...HEADING, options: [option('A', "Don't lose your place & time", true), option('B', 'Stay')] }], '<p data-choice="plans-heading">Don&#39;t lose your place &amp; time</p>'), '');
  // Marked in two states; one of them written by the draft's script, which can't be compared.
  assert.equal(errorsOf([HEADING], MOCK + '<script>el.innerHTML = `<h1 data-choice="plans-heading">${title}</h1>`</script>'), '');
  assert.deepEqual(shownIn(MOCK, 'buy'), { count: 1, texts: ['Start the Pro plan'] });
  // A price or a + in the copy is still copy, so a wrong one is caught; strings the script joins aren't.
  const PRICE = { id: 'price', where: 'Plan card, price', options: [option('A', '$29 a month for 2+ bays', true), option('B', '$29/mo')] };
  assert.equal(errorsOf([PRICE], '<p data-choice="price">$29 a month for 2+ bays</p>'), '');
  assert.match(errorsOf([PRICE], '<p data-choice="price">$39 a month for 2+ bays</p>'), /The draft must show the recommended one/);
  assert.equal(errorsOf([PRICE], MOCK + `<script>el.innerHTML = '<p data-choice="price">' + price + '</p>'</script>`), '');
});

test('the command line says ok or what to fix, and sends only good choices', () => {
  const dir = mkdtempSync(join(tmpdir(), 'choices-'));
  const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });
  assert.match(run('check', dir).stdout, /^ok \(no choices\.json/);
  assert.equal(run(dir).stdout, '');
  writeFileSync(join(dir, 'mock.html'), MOCK);
  writeFileSync(join(dir, 'choices.json'), json(HEADING, BUTTON));
  assert.equal(run('check', dir).stdout.trim(), 'ok');
  assert.deepEqual(JSON.parse(run(dir).stdout).choices.map((c) => c.id), ['plans-heading', 'buy']);
  writeFileSync(join(dir, 'choices.json'), json(HEADING, { ...BUTTON, id: 'pay' }));
  const bad = run('check', dir);
  assert.equal(bad.status, 1);
  assert.match(bad.stdout, /fix: "pay": no element/);
  const sent = run(dir);
  assert.equal(sent.stdout, '');
  assert.match(sent.stderr, /Leaving the choices out/);
});
