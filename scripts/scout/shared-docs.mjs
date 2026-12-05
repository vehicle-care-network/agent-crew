/**
 * Keeps a PR seed from shrinking the shared `settings/*` documents the core flows read. seed.sh takes a
 * snapshot of the `settings` collection once the committed seeds (core and features) have run, and checks
 * it again after each PR seed (this PR's own, and the reused ones). A seed that set a shared array instead
 * of adding to it (`settings/repos = { added: [one repo] }` rather than `FieldValue.arrayUnion`) dropped
 * entries every core flow expects: they are put back, keeping whatever the seed added, and the seed is
 * named in a warning so the next round fixes the seed and not the app. A deleted document is put back whole.
 *
 * Talks to the Firestore emulator over REST (FIRESTORE_EMULATOR_HOST, NEXT_PUBLIC_FIREBASE_PROJECT_ID from
 * .env.local); does nothing without them. Never fails the seeding: seed.sh ignores its exit code.
 *
 * Usage: node shared-docs.mjs snapshot <file>
 *        node shared-docs.mjs restore <file> <seed file>
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const COLLECTION = 'settings';

const key = (v) => JSON.stringify(v);

/**
 * What `after` lost from `before`: one entry per document, `{ id, fields }` where `fields` is the patch
 * that puts the lost values back (each array field as it is now plus what it dropped), or `whole: true`
 * when the document is gone. Documents are `{ <id>: <Firestore REST fields> }`.
 */
export function losses(before, after) {
  const out = [];
  for (const [id, was] of Object.entries(before)) {
    const now = after[id];
    if (!now) {
      out.push({ id, whole: true, fields: was, dropped: Object.keys(was) });
      continue;
    }
    const fields = {};
    const dropped = [];
    for (const [name, value] of Object.entries(was)) {
      const old = value?.arrayValue?.values;
      if (!old?.length) continue;
      const cur = now[name]?.arrayValue?.values ?? [];
      const have = new Set(cur.map(key));
      const lost = old.filter((v) => !have.has(key(v)));
      if (!lost.length) continue;
      fields[name] = { arrayValue: { values: [...cur, ...lost] } };
      dropped.push(`${name} (${lost.length} of ${old.length} gone)`);
    }
    if (dropped.length) out.push({ id, whole: false, fields, dropped });
  }
  return out;
}

/** A top-level field name as an update mask path: backticks unless it is a plain identifier. */
export function fieldPath(name) {
  return /^[A-Za-z_][A-Za-z_0-9]*$/.test(name) ? name : '`' + name.replace(/[`\\]/g, (c) => '\\' + c) + '`';
}

function base() {
  const host = process.env.FIRESTORE_EMULATOR_HOST;
  const project = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || process.env.GCLOUD_PROJECT;
  if (!host || !project) return null;
  return `http://${host}/v1/projects/${project}/databases/(default)/documents/${COLLECTION}`;
}

// "Bearer owner" is the emulator's admin token: rules don't apply to these reads and writes.
const headers = { Authorization: 'Bearer owner', 'Content-Type': 'application/json' };

async function read(url) {
  const docs = {};
  let page = '';
  do {
    const res = await fetch(`${url}?pageSize=300${page ? `&pageToken=${encodeURIComponent(page)}` : ''}`, { headers });
    if (!res.ok) throw new Error(`reading ${COLLECTION}: HTTP ${res.status}`);
    const body = await res.json();
    for (const d of body.documents ?? []) docs[d.name.split('/').pop()] = d.fields ?? {};
    page = body.nextPageToken;
  } while (page);
  return docs;
}

async function main([cmd, file, seed]) {
  const url = base();
  if (!url || !file) return;
  if (cmd === 'snapshot') {
    writeFileSync(file, JSON.stringify(await read(url)));
    return;
  }
  // No snapshot (the emulator didn't answer when it was taken): nothing to compare against.
  const saved = cmd === 'restore' && existsSync(file) ? readFileSync(file, 'utf8') : '';
  if (!saved.trim()) return;
  const before = JSON.parse(saved);
  for (const loss of losses(before, await read(url))) {
    const mask = loss.whole ? '' : Object.keys(loss.fields).map((n) => `updateMask.fieldPaths=${encodeURIComponent(fieldPath(n))}`).join('&');
    const res = await fetch(`${url}/${encodeURIComponent(loss.id)}${mask ? `?${mask}` : ''}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ fields: loss.fields }),
    });
    const what = loss.whole ? 'deleted it' : `dropped ${loss.dropped.join(', ')}`;
    const fix = res.ok ? 'put it back' : `couldn't put it back (HTTP ${res.status})`;
    console.log(
      `::warning::[Scout] PR seed ${seed} changed ${COLLECTION}/${loss.id}: ${what}; ${fix}. ` +
        `A PR seed must add to a shared settings doc (FieldValue.arrayUnion), never set it: rewrite ${seed}.`,
    );
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main(process.argv.slice(2)).catch((e) => {
    console.log(`[Scout] Couldn't check the shared ${COLLECTION} docs: ${e.message}`);
  });
}
