/**
 * Prints why the Playwright run that just ended left nothing to report (results.mjs, `brokenRun`), or
 * nothing when it ran flows. record.sh reads it after each run, with Playwright's exit status as $1.
 *
 * Env: SCOUT_OUT.
 */
import { existsSync, readFileSync } from 'node:fs';
import { brokenRun } from './results.mjs';

const out = process.env.SCOUT_OUT || 'scout-out';
const read = (path) => (existsSync(path) ? readFileSync(path, 'utf8') : '');
let report = null;
try {
  report = JSON.parse(read(`${out}/results.json`) || 'null');
} catch {
  report = null; // Cut short while writing: as good as none.
}
const reason = brokenRun({ report, exitCode: process.argv[2], log: read(`${out}/playwright.log`) });
if (reason) console.log(reason);
