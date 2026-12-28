// node --test scripts/scout/pr-specs.test.mjs
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { prSpecFiles } from './pr-specs.mjs';

function repo(paths) {
  const root = mkdtempSync(join(tmpdir(), 'pr-specs-'));
  for (const path of paths) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), 'x');
  }
  return root;
}

test("a PR run sends its specs, seeds and the helper of its own that pieces.sh keeps in the harness", () => {
  const root = repo([
    'e2e/scout/pr-733-claim-flow.spec.ts',
    'e2e/scout/pr-733-support.ts',
    'e2e/scout/pr-12-old.spec.ts',
    'e2e/scout/_seed/pr-733-claims.mjs',
    'e2e/scout/_support/pr733-claims.ts',
    'e2e/scout/_support/pr-733-seed.ts',
    'e2e/scout/_support/pr7330-other.ts',
    'e2e/scout/_support/pr-12-old.ts',
    'e2e/scout/_support/pr733-sneaky.spec.ts',
    'e2e/scout/_support/pr733/nested.ts',
    'e2e/scout/_support/scout.ts',
    'e2e/scout/core/layout.spec.ts',
  ]);
  try {
    assert.deepEqual(prSpecFiles(733, root).sort(), [
      'e2e/scout/_seed/pr-733-claims.mjs',
      'e2e/scout/_support/pr-733-seed.ts',
      'e2e/scout/_support/pr733-claims.ts',
      'e2e/scout/pr-733-claim-flow.spec.ts',
      'e2e/scout/pr-733-support.ts',
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('no PR or no e2e/scout sends nothing', () => {
  const root = repo(['README.md']);
  try {
    assert.deepEqual(prSpecFiles(733, root), []);
    assert.deepEqual(prSpecFiles(0, root), []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
