// node --test scripts/scout/shared-docs.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fieldPath, losses } from './shared-docs.mjs';

const s = (v) => ({ stringValue: v });
const arr = (...v) => ({ arrayValue: { values: v.map(s) } });
const base = { repos: { added: arr('a/one', 'a/two', 'a/three'), title: s('Repos') }, flags: { on: s('x') } };

test('a seed that only adds to a shared array loses nothing', () => {
  const after = { ...base, repos: { ...base.repos, added: arr('a/one', 'a/two', 'a/three', 'pr/new') } };
  assert.deepEqual(losses(base, after), []);
});

test('a seed that sets a shared array to one repo gets the dropped ones back, and keeps its own', () => {
  const after = { ...base, repos: { added: arr('pr/new') } };
  const [loss, ...rest] = losses(base, after);
  assert.equal(rest.length, 0);
  assert.equal(loss.id, 'repos');
  assert.equal(loss.whole, false);
  // Only the array is patched: the seed's other changes (title gone here) are its own business.
  assert.deepEqual(Object.keys(loss.fields), ['added']);
  assert.deepEqual(loss.fields.added, arr('pr/new', 'a/one', 'a/two', 'a/three'));
  assert.match(loss.dropped[0], /added \(3 of 3 gone\)/);
});

test('a deleted shared doc comes back whole; new docs and empty arrays are left alone', () => {
  const after = { flags: base.flags, extra: { added: arr() } };
  assert.deepEqual(losses(base, after), [{ id: 'repos', whole: true, fields: base.repos, dropped: ['added', 'title'] }]);
  assert.deepEqual(losses({ x: { list: arr() } }, { x: {} }), []);
});

test('field names that are not plain identifiers are quoted for the update mask', () => {
  assert.equal(fieldPath('added'), 'added');
  assert.equal(fieldPath('my-list'), '`my-list`');
  assert.equal(fieldPath('a`b'), '`a\\`b`');
});
