import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkAgent, loadRegistry } from './registry.mjs';

const good = {
  name: 'atlas',
  description: 'Software architect',
  runs: 'before-build',
  produces: { kind: 'document', name: 'plan' },
  model: 'claude-opus-5-5',
};

// A crew `agents/` folder holding `defs` (folder name → agent.json, or a string for a broken file).
function crew(defs, { brief = 'Do the work.', avatars = {} } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'agents-'));
  for (const [folder, def] of Object.entries(defs)) {
    mkdirSync(join(dir, folder));
    writeFileSync(join(dir, folder, 'agent.json'), typeof def === 'string' ? def : JSON.stringify(def));
    if (brief !== null) writeFileSync(join(dir, folder, 'BRIEF.md'), brief);
    if (avatars[folder]) writeFileSync(join(dir, folder, 'avatar.svg'), avatars[folder]);
  }
  return dir;
}

test('a minimal definition passes, with the defaults filled in', () => {
  const { agent, errors } = checkAgent(good, 'atlas');
  assert.deepEqual(errors, []);
  assert.equal(agent.title, 'Atlas');
  assert.equal(agent.responsibility, 'BRIEF.md');
  assert.deepEqual(agent.reads, ['task']);
  assert.equal(agent.gate, 'when-flagged');
  assert.equal(agent.canSkip, true);
  assert.equal(agent.enabled, false);
  assert.equal(agent.produces.title, 'Plan');
  assert.deepEqual(agent.limits, { turns: 80, minutes: 45 });
});

test('a name the crew or HQ already uses is refused', () => {
  for (const name of ['bolt', 'shep', 'cap', 'custom']) {
    const { errors } = checkAgent({ ...good, name }, name);
    assert.match(errors.join('\n'), /taken by the crew or by HQ/);
  }
});

test('the name must match its folder', () => {
  assert.match(checkAgent(good, 'atlas2').errors.join('\n'), /folder is "atlas2"/);
});

test('a place or an output HQ does not run yet says so, and names what works today', () => {
  const slot = checkAgent({ ...good, runs: 'after-deploy' }, 'atlas').errors.join('\n');
  assert.match(slot, /not wired into HQ yet/);
  assert.match(slot, /before-build/);
  const kind = checkAgent({ ...good, produces: { kind: 'changes', name: 'plan' } }, 'atlas').errors.join('\n');
  assert.match(kind, /not wired into HQ yet/);
  assert.match(kind, /document/);
});

test('each wrong field is named', () => {
  const { errors } = checkAgent({ name: 'Atlas!', runs: 'sometime', produces: { kind: 'essay', name: 'task' }, gate: 'maybe', model: 'gpt-9', limits: { turns: 999 }, character: { color: 'blue', avatar: '../x.svg' } }, 'atlas');
  const all = errors.join('\n');
  for (const field of ['"name"', '"description"', '"runs"', '"produces.kind"', '"produces.name"', '"gate"', '"model"', '"limits.turns"', '"character.color"', '"character.avatar"']) assert.ok(all.includes(field), `${field} is named in: ${all}`);
});

test('a folder is loaded with its brief, in order', () => {
  const dir = crew({ zed: { ...good, name: 'zed', produces: { kind: 'document', name: 'notes' }, order: 5 }, atlas: good });
  const { agents, errors } = loadRegistry(dir);
  assert.deepEqual(errors, []);
  assert.deepEqual(agents.map((a) => a.name), ['zed', 'atlas']);
});

test('a missing brief, broken JSON and a scripted avatar are each reported', () => {
  assert.match(loadRegistry(crew({ atlas: good }, { brief: null })).errors.join('\n'), /atlas: the brief BRIEF\.md is missing/);
  assert.match(loadRegistry(crew({ atlas: '{ "name": ' })).errors.join('\n'), /atlas: agent\.json is not valid JSON/);
  const withAvatar = { ...good, character: { avatar: 'avatar.svg' } };
  assert.match(loadRegistry(crew({ atlas: withAvatar }, { avatars: { atlas: '<svg onload="x()"></svg>' } })).errors.join('\n'), /plain SVG/);
  assert.deepEqual(loadRegistry(crew({ atlas: withAvatar }, { avatars: { atlas: '<svg><circle r="4"/></svg>' } })).errors, []);
});

test('two agents cannot produce the same document', () => {
  const { errors } = loadRegistry(crew({ atlas: good, penny: { ...good, name: 'penny' } }));
  assert.match(errors.join('\n'), /penny: "plan" is already produced by atlas/);
});

test('reading a document needs an agent that produces it, earlier in the same place', () => {
  const reader = { ...good, name: 'penny', produces: { kind: 'document', name: 'copy' }, reads: ['task', 'plan'] };
  assert.match(loadRegistry(crew({ penny: reader })).errors.join('\n'), /penny: reads "plan", which no defined agent produces/);
  assert.deepEqual(loadRegistry(crew({ penny: reader, atlas: { ...good, order: 10 } })).errors, []);
  assert.match(loadRegistry(crew({ penny: { ...reader, order: 1 }, atlas: good })).errors.join('\n'), /atlas runs after it/);
});

test('no agents folder is an empty crew, not an error', () => {
  assert.deepEqual(loadRegistry(join(tmpdir(), 'no-such-agents-folder')), { agents: [], errors: [] });
});
