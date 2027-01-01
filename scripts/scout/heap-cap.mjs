// The V8 heap cap for Scout's `next dev`, which start-app.sh adds to NODE_OPTIONS.
//
// Next caps its dev server's heap at half of os.totalmem() by itself. That counts the whole machine (not a
// container's memory limit) and leaves out everything else Scout runs beside it: Chromium, the Firebase
// emulators' Java, Playwright and Scout's agent. In a 4 GB sandbox with no swap the server grew past what
// was left and the kernel killed it outright: no error, the app just gone, twice in one recorded run. With
// a smaller cap Next restarts itself first ("approaching the used memory threshold, restarting"), which
// record.sh waits for. A cap the repo already set in NODE_OPTIONS is left as it is.
//
// Prints "<cap MB> <memory MB>", or nothing when NODE_OPTIONS already has a cap.
// Usage: node scripts/scout/heap-cap.mjs
import { readFileSync } from 'node:fs';
import { totalmem } from 'node:os';
import { fileURLToPath } from 'node:url';

/** The share of the memory `next dev`'s heap may have: the rest is for its own native memory and the others. */
export const HEAP_SHARE = 0.4;

const MB = 1024 * 1024;

/**
 * The cap in MB and the memory it was worked out from, or null when `nodeOptions` already sets one.
 * `limits` are memory limits in bytes (a cgroup's; 0, NaN or "no limit" values are ignored), `totalMem`
 * is the machine's RAM: the smallest of them is the memory this computer gives Scout.
 */
export function heapCap({ nodeOptions = '', limits = [], totalMem }) {
  if (/--max[-_]old[-_]space[-_]size\b/.test(nodeOptions)) return null;
  const memory = Math.min(totalMem, ...limits.filter((n) => Number.isFinite(n) && n > 0));
  return { capMb: Math.floor((memory / MB) * HEAP_SHARE), memoryMb: Math.floor(memory / MB) };
}

const read = (path) => {
  try {
    return Number(readFileSync(path, 'utf8').trim());
  } catch {
    return NaN;
  }
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const cap = heapCap({
    nodeOptions: process.env.NODE_OPTIONS,
    // Node's own reading of the cgroup's limit, and the cgroup v2 file itself ("max" reads as NaN).
    limits: [process.constrainedMemory?.() ?? 0, read('/sys/fs/cgroup/memory.max')],
    totalMem: totalmem(),
  });
  if (cap) console.log(`${cap.capMb} ${cap.memoryMb}`);
}
