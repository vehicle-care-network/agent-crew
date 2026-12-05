#!/usr/bin/env node
/**
 * Works out the crew's next release from the change entries pull requests add, so no pull request edits
 * VERSION or CHANGELOG.md (two files nearly every one of them used to touch, and so fight over).
 *
 * A pull request adds one file under changes/ (see changes/README.md). When it reaches main, the release
 * workflow runs this in a checkout of main: it finds the entries added since the last version tag, raises
 * the version by the largest bump among them, and writes VERSION and CHANGELOG.md for the release commit
 * the workflow then tags. Main itself is never written: its VERSION is the last version set by hand
 * (a floor, for a major bump), and its CHANGELOG.md stops at the last release made the old way.
 *
 * Prints `version=<x.y.z>` (to $GITHUB_OUTPUT too), or `version=` when there is nothing to release.
 */
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const BUMPS = ['patch', 'minor'];

/** "v1.16.1" → [1, 16, 1]; null for anything else, and for HQ's dated release tags (v2026.12.04), whose first part is a year. */
export function crewVersion(tag) {
  const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(String(tag).trim());
  if (!m) return null;
  const v = m.slice(1).map(Number);
  return v[0] < 1000 ? v : null;
}

export const compare = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
export const show = (v) => v.join('.');

/** The highest crew version among the tags, or null. */
export function latestVersion(tags) {
  return tags.map(crewVersion).filter(Boolean).sort(compare).pop() ?? null;
}

/**
 * One change entry: an optional first line `bump: minor` (or `patch`, the default), then the bullets that
 * go in the changelog as written. Throws on an empty entry or a bump it doesn't know, so a bad file fails
 * the release where a person sees it and never ships as a blank line.
 */
export function parseEntry(text, name = 'entry') {
  const lines = String(text).replace(/\r\n/g, '\n').split('\n');
  let bump = 'patch';
  const first = lines.findIndex((l) => l.trim());
  const m = first >= 0 ? /^bump:\s*(\S+)\s*$/i.exec(lines[first]) : null;
  if (m) {
    bump = m[1].toLowerCase();
    if (!BUMPS.includes(bump)) throw new Error(`${name}: bump is '${m[1]}', expected patch or minor (a major release is set by hand in VERSION)`);
    lines.splice(0, first + 1);
  }
  const body = lines.join('\n').trim();
  if (!body) throw new Error(`${name}: the entry is empty`);
  return { bump, body: /^[-*] /.test(body) ? body : `- ${body}` };
}

export function bumped(v, bump) {
  return bump === 'minor' ? [v[0], v[1] + 1, 0] : [v[0], v[1], v[2] + 1];
}

/**
 * The version to release, or null for none. `latest` is the last released version, `entries` the new
 * change entries, `floor` what VERSION on main says. Entries raise the last version by their largest bump;
 * a VERSION set higher by hand wins, and with no entries is a release of its own.
 */
export function nextVersion(latest, entries, floor) {
  const base = latest ?? [0, 0, 0];
  const byEntries = entries.length ? bumped(base, entries.some((e) => e.bump === 'minor') ? 'minor' : 'patch') : null;
  const byHand = floor && compare(floor, base) > 0 ? floor : null;
  if (byEntries && byHand) return compare(byHand, byEntries) > 0 ? byHand : byEntries;
  return byEntries ?? byHand;
}

/** A changelog as its text before the first version and its `## x.y.z` sections, newest first as written. */
export function readChangelog(text) {
  const parts = String(text).replace(/\r\n/g, '\n').split(/^## +(\S+)[ \t]*$/m);
  const sections = [];
  for (let i = 1; i < parts.length; i += 2) sections.push({ version: parts[i], body: parts[i + 1].trim() });
  return { head: parts[0].trim(), sections };
}

/** What the assembled changelog says of itself, in place of whatever the last one opened with. */
export const HEAD = '# Changelog\n\nCallers pin `@v1`, which moves to each release. Each pull request adds its entry as a file under `changes/`;\nthe release workflow assembles them here ([how](docs/reference.md#releasing-the-crew)).';

/** A section's body as its top-level bullets, each with the lines it wraps onto. */
const bullets = (body) => body.split(/^(?=[-*] )/m).map((b) => b.trim()).filter(Boolean);

/**
 * What main's CHANGELOG.md gained by hand that no release has shipped: the section of a pull request from
 * before change entries, which may land after its version number was taken (by this release or a later
 * one). Each section becomes an entry, so it raises the version from the last release like any other and
 * its bullets go under that version, never under the number it was written with. A bullet counts as
 * shipped when the released changelog has it word for word, under any version. A section numbered x.y.0
 * asked for a minor release; any other, a patch.
 */
export function byHandEntries(released, main) {
  const shipped = new Set(readChangelog(released).sections.flatMap((s) => bullets(s.body)));
  return readChangelog(main).sections.flatMap((s) => {
    const body = bullets(s.body).filter((b) => !shipped.has(b)).join('\n');
    if (!body) return [];
    const v = crewVersion(s.version);
    return [{ bump: v && v[2] === 0 ? 'minor' : 'patch', body }];
  });
}

/** The changelog for the release: the last release's, with this release's entries in a section above it. */
export function assemble({ released, version, entries }) {
  const added = entries.map((e) => e.body).join('\n');
  const sections = [{ version, body: added || '- No change entries: released by a change to `VERSION`.' }, ...readChangelog(released).sections];
  return `${HEAD}\n\n${sections.map((s) => `## ${s.version}\n\n${s.body}`).join('\n\n')}\n`;
}

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).trim();
const tryGit = (...args) => {
  try {
    return git(...args);
  } catch {
    return null;
  }
};

function main() {
  const out = (version) => {
    console.log(`version=${version}`);
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `version=${version}\n`);
  };
  const latest = latestVersion(git('tag', '-l', 'v*').split('\n'));
  const tag = latest ? `v${show(latest)}` : null;
  // A later push was released first and took this commit with it: nothing left to do here.
  if (tag && tryGit('merge-base', '--is-ancestor', 'HEAD', tag) !== null) {
    console.log(`[Release] ${git('rev-parse', '--short', 'HEAD')} is already in ${tag}`);
    return out('');
  }
  const names = (tag ? git('diff', '--name-only', '--diff-filter=A', tag, 'HEAD', '--', 'changes/') : git('ls-files', 'changes/'))
    .split('\n')
    .filter((f) => f.endsWith('.md') && f !== 'changes/README.md')
    .sort();
  const released = (tag && tryGit('show', `${tag}:CHANGELOG.md`)) ?? readFileSync('CHANGELOG.md', 'utf8');
  const byHand = byHandEntries(released, readFileSync('CHANGELOG.md', 'utf8'));
  const entries = [...names.map((f) => parseEntry(readFileSync(f, 'utf8'), f)), ...byHand];
  const floor = crewVersion(tryGit('show', 'HEAD:VERSION') ?? '');
  const next = nextVersion(latest, entries, floor);
  if (!next) {
    console.log('[Release] No new change entries and VERSION was not raised: nothing to release');
    return out('');
  }
  const version = show(next);
  writeFileSync('CHANGELOG.md', assemble({ released, version, entries }));
  writeFileSync('VERSION', `${version}\n`);
  const from = [...names, ...(byHand.length ? [`${byHand.length} section(s) written into CHANGELOG.md by hand`] : [])];
  console.log(`[Release] ${version} from ${from.length ? from.join(', ') : 'VERSION'}`);
  out(version);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    main();
  } catch (e) {
    console.error(`::error::${e.message}`);
    process.exit(1);
  }
}
