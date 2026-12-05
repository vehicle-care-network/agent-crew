import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assemble, byHandEntries, crewVersion, HEAD, latestVersion, nextVersion, parseEntry, readChangelog, show } from './assemble.mjs';

test('crew versions are told from HQ\'s dated release tags', () => {
  assert.deepEqual(crewVersion('v1.16.1'), [1, 16, 1]);
  assert.deepEqual(crewVersion('1.9.0\n'), [1, 9, 0]);
  assert.equal(crewVersion('v2026.12.04'), null);
  assert.equal(crewVersion('v2026.11.29.5'), null);
  assert.equal(crewVersion('v1'), null);
  assert.deepEqual(latestVersion(['v1', 'v1.9.1', 'v1.16.1', 'v1.16.0', 'v2026.11.29', 'v2026.11.29.5']), [1, 16, 1]);
  assert.equal(latestVersion(['v1', 'nightly']), null);
});

test('an entry is its bullets, with patch as the default bump', () => {
  assert.deepEqual(parseEntry('- **Scout retries a seed.** Why.\n'), { bump: 'patch', body: '- **Scout retries a seed.** Why.' });
  assert.deepEqual(parseEntry('\nbump: Minor\n\n- **A new agent.**\n  More.\n'), { bump: 'minor', body: '- **A new agent.**\n  More.' });
  assert.deepEqual(parseEntry('One plain sentence.'), { bump: 'patch', body: '- One plain sentence.' });
});

test('a bad entry stops the release and names the file', () => {
  assert.throws(() => parseEntry('bump: major\n\n- x', 'changes/a.md'), /changes\/a\.md: bump is 'major'/);
  assert.throws(() => parseEntry('bump: minor\n\n', 'changes/b.md'), /changes\/b\.md: the entry is empty/);
  assert.throws(() => parseEntry('', 'changes/c.md'), /empty/);
});

test('the next version is the largest bump among the entries', () => {
  const patch = { bump: 'patch', body: '- a' };
  const minor = { bump: 'minor', body: '- b' };
  assert.equal(show(nextVersion([1, 16, 1], [patch], [1, 16, 1])), '1.16.2');
  assert.equal(show(nextVersion([1, 16, 1], [patch, minor, patch], [1, 16, 1])), '1.17.0');
  assert.equal(nextVersion([1, 16, 1], [], [1, 16, 1]), null);
  assert.equal(nextVersion([1, 16, 1], [], null), null);
});

test('a VERSION raised by hand is a release, and wins when it is higher', () => {
  const patch = { bump: 'patch', body: '- a' };
  assert.equal(show(nextVersion([1, 16, 1], [], [2, 0, 0])), '2.0.0');
  assert.equal(show(nextVersion([1, 16, 1], [patch], [2, 0, 0])), '2.0.0');
  assert.equal(show(nextVersion([1, 16, 1], [patch], [1, 16, 2])), '1.16.2');
  // A VERSION left behind by an older pull request never takes the version back.
  assert.equal(show(nextVersion([1, 17, 0], [patch], [1, 16, 2])), '1.17.1');
});

const RELEASED = '# Changelog\n\nCallers pin `@v1`.\n\n## 1.16.1\n\n- **One.** Text.\n\n## 1.16.0\n\n- **Zero.**\n';

test('the changelog gains a section for the release above the older ones', () => {
  const out = assemble({ released: RELEASED, version: '1.17.0', entries: [{ bump: 'minor', body: '- **New.** A.' }, { bump: 'patch', body: '- **Fix.** B.' }] });
  assert.equal(out, HEAD + '\n\n## 1.17.0\n\n- **New.** A.\n- **Fix.** B.\n\n## 1.16.1\n\n- **One.** Text.\n\n## 1.16.0\n\n- **Zero.**\n');
  assert.deepEqual(readChangelog(out).sections.map((s) => s.version), ['1.17.0', '1.16.1', '1.16.0']);
});

test('a section an older pull request wrote into main by hand is released under the next version', () => {
  // #73's way: VERSION 1.16.2 and a 1.16.2 section, landing after 1.17.0 was released from entries.
  const v170 = assemble({ released: RELEASED, version: '1.17.0', entries: [{ bump: 'minor', body: '- **New.** A.' }] });
  const main = RELEASED.replace('## 1.16.1', '## 1.16.2\n\n- **By hand.**\n  Wrapped.\n\n## 1.16.1');
  const byHand = byHandEntries(v170, main);
  assert.deepEqual(byHand, [{ bump: 'patch', body: '- **By hand.**\n  Wrapped.' }]);
  assert.equal(show(nextVersion([1, 17, 0], byHand, [1, 16, 2])), '1.17.1');
  const v171 = assemble({ released: v170, version: '1.17.1', entries: byHand });
  assert.deepEqual(readChangelog(v171).sections.map((s) => s.version), ['1.17.1', '1.17.0', '1.16.1', '1.16.0']);
  assert.match(v171, /## 1\.17\.1\n\n- \*\*By hand\.\*\*\n  Wrapped\.\n\n## 1\.17\.0/);
  // Once released, main's copy of it is not released again.
  assert.deepEqual(byHandEntries(v171, main), []);
});

test('a hand-written section is matched on its bullets, not its version number', () => {
  // #74's way: its own 1.17.0 section, after 1.17.0 was taken by entries. A x.y.0 section asked for a minor.
  const v170 = assemble({ released: RELEASED, version: '1.17.0', entries: [{ bump: 'minor', body: '- **New.** A.' }] });
  const main = RELEASED.replace('## 1.16.1', '## 1.17.0\n\n- **Other.** B.\n\n## 1.16.1');
  const byHand = byHandEntries(v170, main);
  assert.deepEqual(byHand, [{ bump: 'minor', body: '- **Other.** B.' }]);
  assert.equal(show(nextVersion([1, 17, 0], byHand, [1, 17, 0])), '1.18.0');
  // Main's sections a release already has, and a bullet added by hand to one, are told apart.
  assert.deepEqual(byHandEntries(RELEASED, RELEASED), []);
  assert.deepEqual(byHandEntries(RELEASED, RELEASED.replace('- **One.** Text.', '- **One.** Text.\n- **Late.**')), [{ bump: 'patch', body: '- **Late.**' }]);
});

test('a release made only by raising VERSION says so', () => {
  const out = assemble({ released: RELEASED, version: '2.0.0', entries: [] });
  assert.match(out, /## 2\.0\.0\n\n- No change entries: released by a change to `VERSION`\.\n\n## 1\.16\.1/);
});
