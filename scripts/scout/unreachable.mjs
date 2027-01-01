/**
 * Prints the title of every flow in the recorded run that failed only because the app under test wasn't
 * answering (results.mjs, `unreachable`), one per line; nothing when there are none. record.sh reads it
 * to decide whether the run says anything about the code. `--console` also counts a flow whose console
 * shows the app going away after its page loaded (`byConsole`), and `--cut-off` one whose only problem is a
 * script cut off while `next dev` restarted (`cutOff`).
 *
 * Env: SCOUT_OUT, SCOUT_BASE_URL.
 */
import { loadTests, unreachable } from './results.mjs';

const out = process.env.SCOUT_OUT || 'scout-out';
const byConsole = process.argv.includes('--console');
const cutOff = process.argv.includes('--cut-off');
for (const row of unreachable(loadTests(out) ?? [], process.env.SCOUT_BASE_URL || '', { byConsole, cutOff })) console.log(row.title);
