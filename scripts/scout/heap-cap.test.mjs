// node --test scripts/scout/heap-cap.test.mjs
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { heapCap } from './heap-cap.mjs';

const GB = 1024 ** 3;

test('a container limit below the RAM is the memory the cap is worked out from', () => {
  // The sandbox Scout was killed in: 4 GB cgroup limit on a machine reporting a little more.
  assert.deepEqual(heapCap({ limits: [4 * GB], totalMem: 4.18 * GB }), { capMb: 1638, memoryMb: 4096 });
  // Below half, which is what Next takes by itself, so it restarts before the kernel kills it.
  assert.ok(1638 < 4.18 * 1024 * 0.5);
});

test('without a limit the RAM is used: "max", 0 and a limit above the RAM are ignored', () => {
  const plain = { capMb: Math.floor(16 * 1024 * 0.4), memoryMb: 16 * 1024 };
  assert.deepEqual(heapCap({ totalMem: 16 * GB }), plain);
  assert.deepEqual(heapCap({ limits: [0, NaN], totalMem: 16 * GB }), plain);
  // What an unlimited cgroup can read as (2^64 - 1, or the v1 "no limit" page-rounded maximum).
  assert.deepEqual(heapCap({ limits: [2 ** 64 - 1, 9223372036854771712], totalMem: 16 * GB }), plain);
});

test('the smallest of several limits wins', () => {
  assert.equal(heapCap({ limits: [8 * GB, 2 * GB], totalMem: 16 * GB }).capMb, Math.floor(2048 * 0.4));
});

test('a cap the repo already set in NODE_OPTIONS is left alone', () => {
  assert.equal(heapCap({ nodeOptions: '--max-old-space-size=3072', totalMem: 4 * GB }), null);
  assert.equal(heapCap({ nodeOptions: '--enable-source-maps --max_old_space_size=3072', totalMem: 4 * GB }), null);
  assert.ok(heapCap({ nodeOptions: '--enable-source-maps', totalMem: 4 * GB }));
});

test('run as a script it prints the cap and the memory, or nothing when NODE_OPTIONS has one', () => {
  const script = join(dirname(fileURLToPath(import.meta.url)), 'heap-cap.mjs');
  const run = (NODE_OPTIONS) => spawnSync('node', [script], { encoding: 'utf8', env: { ...process.env, NODE_OPTIONS } });
  assert.match(run('').stdout, /^\d+ \d+\n$/);
  assert.equal(run('--max-old-space-size=1024').stdout, '');
});
