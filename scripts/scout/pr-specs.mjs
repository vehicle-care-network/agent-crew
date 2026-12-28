/**
 * The files a Scout run on a PR wrote for that PR, which go to HQ with its evidence (upload-evidence.mjs)
 * and come back on its next run (`hq.mjs specs-pull`): its specs (`e2e/scout/pr-<n>-*`), their seeds
 * (`e2e/scout/_seed/`), and a helper of its own at the top of the harness named after the PR
 * (`e2e/scout/_support/pr-<n>-*` or `pr<n>-*`, not a spec). pieces.sh keeps that helper through the
 * restore; without it here, a run that reuses the specs can't load them.
 */
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const files = (dir) => (existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).filter((f) => f.isFile()).map((f) => f.name) : []);

/** Paths relative to `root` (the repo), in the order they're sent. */
export function prSpecFiles(pr, root = '.') {
  if (!pr || !existsSync(join(root, 'e2e/scout'))) return [];
  const own = (f) => f.startsWith(`pr-${pr}-`) || f.startsWith(`pr${pr}-`);
  return [
    ...files(join(root, 'e2e/scout')).filter((f) => f.startsWith(`pr-${pr}-`)).map((f) => `e2e/scout/${f}`),
    ...files(join(root, 'e2e/scout/_seed')).map((f) => `e2e/scout/_seed/${f}`),
    ...files(join(root, 'e2e/scout/_support')).filter((f) => own(f) && !f.includes('.spec.')).map((f) => `e2e/scout/_support/${f}`),
  ];
}
