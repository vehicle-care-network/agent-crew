import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { blockedNote, readStep, report } from './needs-person.mjs';

const SCRIPT = fileURLToPath(new URL('./needs-person.mjs', import.meta.url));
const INDEX = { kind: 'index', title: 'Create the composite index on bookings (shopId, startAt)', detail: 'The query in lib/bookings.ts needs it.', command: 'firebase deploy --only firestore:indexes', where: 'A checkout of this repo' };

test('keeps what the agent wrote, typed', () => {
  assert.deepEqual(readStep(INDEX), { ...INDEX, action: true });
  assert.deepEqual(report('bolt', readStep(INDEX)), { agent: 'bolt', type: 'needsPerson', ...INDEX, action: true });
});

test('needs a title; an unknown kind is other', () => {
  assert.equal(readStep({ kind: 'index', detail: 'x' }), null);
  assert.equal(readStep(null), null);
  assert.equal(readStep([INDEX]), null);
  assert.deepEqual(readStep({ kind: 'magic', title: ' Do   it ' }), { kind: 'other', title: 'Do it', detail: '', action: true });
});

test('only an outside cause can be nothing to do', () => {
  assert.equal(readStep({ kind: 'outside', title: 'Stripe returned 503 once', action: false }).action, false);
  assert.equal(readStep({ kind: 'outside', title: 'The provider retired v1' }).action, true);
  assert.equal(readStep({ kind: 'secret', title: 'Add the key', action: false }).action, true);
});

test('cuts long text', () => {
  const s = readStep({ title: 'a'.repeat(500), detail: 'b'.repeat(5000), command: 'c'.repeat(5000), where: 'd'.repeat(900) });
  assert.deepEqual([s.title.length, s.detail.length, s.command.length, s.where.length], [200, 2000, 1000, 300]);
});

test('reads as a blocked note for an HQ without the report', () => {
  assert.equal(blockedNote(readStep(INDEX)), '# Blocked: Create the composite index on bookings (shopId, startAt)\nThe query in lib/bookings.ts needs it.\nWhere: A checkout of this repo\nCommand: firebase deploy --only firestore:indexes');
});

test('the command prints the report, or nothing and exit 1', () => {
  const dir = mkdtempSync(join(tmpdir(), 'needs-person-'));
  const good = join(dir, 'good.json');
  writeFileSync(good, JSON.stringify(INDEX));
  assert.deepEqual(JSON.parse(execFileSync('node', [SCRIPT, 'patch', good], { encoding: 'utf8' })), { agent: 'patch', type: 'needsPerson', ...INDEX, action: true });
  assert.match(execFileSync('node', [SCRIPT, '--blocked', good], { encoding: 'utf8' }), /^# Blocked: Create the composite index/);
  const bad = join(dir, 'bad.json');
  writeFileSync(bad, '{ not json');
  for (const file of [bad, join(dir, 'missing.json')]) {
    const r = spawnSync('node', [SCRIPT, 'bolt', file], { encoding: 'utf8' });
    assert.equal(r.status, 1);
    assert.equal(r.stdout, '');
  }
});
