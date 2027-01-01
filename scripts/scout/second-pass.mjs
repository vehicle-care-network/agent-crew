/**
 * record.sh's second recorded pass, which runs again only the flows that failed in the first.
 *
 *   second-pass.mjs grep          prints the `--grep` for the flows that failed in $SCOUT_OUT/results.json
 *                                 (results.mjs `retryGrep`), narrowed by SCOUT_ONLY_GREP when it is set
 *   second-pass.mjs merge <dir>   merges the second pass ($SCOUT_OUT/results.json and steps.json) over the
 *                                 first pass's, kept aside in <dir> (results.mjs `mergeRuns`), in place
 *
 * Env: SCOUT_OUT, SCOUT_ONLY_GREP.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { loadSteps } from './steps.mjs';
import { loadTests, mergeRuns, retryGrep } from './results.mjs';

const out = process.env.SCOUT_OUT || 'scout-out';
const [command, first] = process.argv.slice(2);
if (command === 'grep') {
  process.stdout.write(retryGrep(loadTests(out) ?? [], process.env.SCOUT_ONLY_GREP || ''));
} else if (command === 'merge' && first) {
  const read = (file) => JSON.parse(readFileSync(file, 'utf8'));
  writeFileSync(`${out}/results.json`, JSON.stringify(mergeRuns(read(`${first}/results.json`), read(`${out}/results.json`))));
  if (existsSync(`${first}/steps.json`)) {
    const steps = loadSteps(first);
    writeFileSync(`${out}/steps.json`, JSON.stringify({ ...steps, tests: { ...steps.tests, ...loadSteps(out).tests } }, null, 1));
  }
} else {
  console.error('[Scout] Usage: second-pass.mjs grep | second-pass.mjs merge <first-pass dir>');
  process.exit(2);
}
