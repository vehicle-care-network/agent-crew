// node --test scripts/scout/env-lock.test.mjs
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const lib = join(dirname(fileURLToPath(import.meta.url)), 'env-lock.sh');
const started = [];
after(() => started.forEach((pid) => { try { process.kill(pid, 'SIGKILL'); } catch {} }));

/** A checkout and a lock of its own, so tests never meet each other or a real Scout run on this machine. */
const checkout = () => realpathSync(mkdtempSync(join(tmpdir(), 'scout-env-')));
const lockIn = (dir) => join(dir, 'the.lock');

/** Runs a few lines with env-lock.sh loaded, from `dir`, the way start-env.sh does (strict mode). */
function sh(dir, lock, lines, env = {}) {
  return new Promise((resolve) => {
    const child = spawn('bash', ['-c', `set -euo pipefail; . "${lib}"; ${lines}`], { cwd: dir, env: { ...process.env, SCOUT_ENV_LOCK: lock, SCOUT_RUN_PID: '', ...env } });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    child.on('close', (status) => resolve({ status, out }));
  });
}

/** A process that looks like one of Scout's servers (`name` is its command line), in a group of its own. */
function server(name) {
  const child = spawn('bash', ['-c', `exec -a "${name}" sleep 120`], { detached: true, stdio: 'ignore' });
  child.unref();
  started.push(child.pid);
  return child.pid;
}
const alive = (pid) => spawnSync('kill', ['-0', String(pid)]).status === 0;
const gone = async (pid) => { for (let i = 0; i < 40 && alive(pid); i++) await new Promise((r) => setTimeout(r, 50)); return !alive(pid); };

test('the first run takes the environment; a second is refused and told whose it is', async () => {
  const [a, b] = [checkout(), checkout()];
  const lock = lockIn(a);
  const emulators = server('npm exec firebase-tools@15 emulators:start');
  const first = await sh(a, lock, `scout_lock_take 0 3200 8080 9099; scout_lock_add ${emulators}`);
  assert.equal(first.status, 0, first.out);
  assert.match(readFileSync(join(lock, 'owner'), 'utf8'), new RegExp(`^dir=${a}\\nrun=\\napp=3200\\nfs=8080\\nauth=9099\\n$`));

  const second = await sh(b, lock, 'scout_lock_take 0 3200 8080 9099 && echo TOOK');
  assert.equal(second.status, 1);
  assert.doesNotMatch(second.out, /TOOK/);
  assert.match(second.out, new RegExp(`Another run has Scout's app and emulators up on this computer \\(started from ${a}\\)`));
  assert.match(second.out, /stop-env\.sh in that folder/);
  assert.ok(alive(emulators), "the first run's emulators are not the second's to stop");
});

test('started again in the same checkout, the environment is already its own', async () => {
  const a = checkout();
  const lock = lockIn(a);
  await sh(a, lock, `scout_lock_take 0 3200 8080 9099; scout_lock_add ${server('npm exec next dev -p 3200')}`);
  const again = await sh(a, lock, 'scout_lock_take 0 3200 8080 9099; echo "held=$SCOUT_ENV_HELD"');
  assert.equal(again.status, 0, again.out);
  assert.match(again.out, /held=1/);
});

test('a run waits for the one before it to stop', async () => {
  const [a, b] = [checkout(), checkout()];
  const lock = lockIn(a);
  await sh(a, lock, `scout_lock_take 0 3200 8080 9099; scout_lock_add ${server('npm exec next dev -p 3200')}`);
  const waiting = sh(b, lock, 'scout_lock_take 60 3200 8080 9099 && echo TOOK');
  await new Promise((r) => setTimeout(r, 1500));
  assert.equal((await sh(a, lock, 'scout_lock_release')).status, 0);
  const second = await waiting;
  assert.equal(second.status, 0, second.out);
  assert.match(second.out, /this run waits for it to finish, up to 1 minutes/);
  assert.match(second.out, /TOOK/);
  assert.match(readFileSync(join(lock, 'owner'), 'utf8'), new RegExp(`^dir=${b}\\n`));
});

test('stop gives the environment back and stops what it lists, the Firestore emulator in its own group too', async () => {
  const a = checkout();
  const lock = lockIn(a);
  const [emulators, java] = [server('npm exec firebase-tools@15 emulators:start'), server('/usr/bin/java -jar cloud-firestore-emulator-v1.jar --port 8080')];
  await sh(a, lock, `scout_lock_take 0 3200 8080 9099; scout_lock_add ${emulators} ${java}`);
  const other = await sh(checkout(), lock, 'scout_lock_release');
  assert.equal(other.status, 0);
  assert.ok(existsSync(lock) && alive(java), "another checkout's stop leaves it alone");

  assert.equal((await sh(a, lock, 'scout_lock_release')).status, 0);
  assert.ok(!existsSync(lock));
  assert.ok((await gone(emulators)) && (await gone(java)));
});

test('what a killed run left behind is stopped by the next run, which then takes the environment', async () => {
  const [a, b] = [checkout(), checkout()];
  const lock = lockIn(b);
  const [app, java] = [server('npm exec next dev -p 3200'), server('/usr/bin/java -jar cloud-firestore-emulator-v1.jar --port 8080')];
  // The run that started it (pid 999999) is gone, its checkout and its servers are still there.
  await sh(a, lock, `scout_lock_take 0 3200 8080 9099; scout_lock_add ${app} ${java}`, { SCOUT_RUN_PID: '999999' });
  const next = await sh(b, lock, 'scout_lock_take 0 3200 8080 9099 && echo TOOK');
  assert.equal(next.status, 0, next.out);
  assert.match(next.out, new RegExp(`An earlier run left Scout's app and emulators behind \\(${a}\\); stopping what is left of them`));
  assert.match(next.out, /TOOK/);
  assert.ok((await gone(app)) && (await gone(java)));
  assert.match(readFileSync(join(lock, 'owner'), 'utf8'), new RegExp(`^dir=${b}\\n`));
});

test('an environment whose checkout is gone, or with nothing left running, is left over too', async () => {
  const [a, b, c] = [checkout(), checkout(), checkout()];
  const lock = lockIn(c);
  const app = server('npm exec next dev -p 3211');
  await sh(a, lock, `scout_lock_take 0 3211 18081 19091; scout_lock_add ${app}`);
  rmSync(a, { recursive: true });
  const next = await sh(b, lock, 'scout_lock_take 0 3200 8080 9099 && echo TOOK');
  assert.match(next.out, /TOOK/, next.out);
  assert.ok(await gone(app));

  // b's own servers are gone (only start-env.sh's pid is listed, and that shell has exited).
  const last = await sh(c, lock, 'scout_lock_take 0 3200 8080 9099 && echo TOOK');
  assert.match(last.out, /TOOK/, last.out);
});

test('a listed pid that is no longer one of Scout servers is never stopped', async () => {
  const [a, b] = [checkout(), checkout()];
  const lock = lockIn(b);
  const stranger = server('some other program');
  await sh(a, lock, `scout_lock_take 0 3200 8080 9099; scout_lock_add ${stranger}`, { SCOUT_RUN_PID: '999999' });
  const next = await sh(b, lock, 'scout_lock_take 0 3200 8080 9099 && echo TOOK');
  assert.match(next.out, /TOOK/, next.out);
  assert.ok(alive(stranger));
});

test("a port that already answers is refused, with what holds it and how to free it; a free one isn't", async () => {
  const dir = checkout();
  const http = createServer((_, res) => res.end('someone else'));
  await new Promise((r) => http.listen(0, 'localhost', r));
  const { port } = http.address();
  const busy = await sh(dir, lockIn(dir), `scout_ports_free 0 ${port} && echo FREE`);
  assert.equal(busy.status, 1);
  assert.doesNotMatch(busy.out, /FREE/);
  assert.match(busy.out, new RegExp(`Port ${port} is already in use on this computer`));
  assert.match(busy.out, /it won't test against someone else's/);
  assert.match(busy.out, /SCOUT_APP_PORT, SCOUT_FS_PORT, SCOUT_AUTH_PORT/);
  if (spawnSync('which', ['lsof']).status === 0) assert.match(busy.out, new RegExp(`\\(kill ${process.pid}\\)`));

  await new Promise((r) => http.close(r));
  const free = await sh(dir, lockIn(dir), `scout_ports_free 0 ${port} && echo FREE`);
  assert.equal(free.status, 0, free.out);
  assert.match(free.out, /FREE/);
});

test("where the lock can't be written at all, a run goes on without it, with a warning", async () => {
  const dir = checkout();
  const lock = join(dir, 'no-such-folder', 'the.lock');
  const r = await sh(dir, lock, 'scout_lock_take 0 3200 8080 9099 && echo WENT_ON; scout_lock_add 1; scout_lock_release');
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /::warning::\[ScoutEnv\] Can't write .*the\.lock/);
  assert.match(r.out, /WENT_ON/);
  assert.ok(!existsSync(lock));
});

test('a left-over server that ignores being asked to stop is killed before the next run starts', async () => {
  const [a, b] = [checkout(), checkout()];
  const lock = lockIn(b);
  const stubborn = spawn('bash', ['-c', `trap '' TERM; exec -a "npm exec next dev -p 3200" sleep 120`], { detached: true, stdio: 'ignore' });
  stubborn.unref();
  started.push(stubborn.pid);
  await sh(a, lock, `scout_lock_take 0 3200 8080 9099; scout_lock_add ${stubborn.pid}`, { SCOUT_RUN_PID: '999999' });
  const next = await sh(b, lock, 'scout_lock_take 0 3200 8080 9099 && echo TOOK');
  assert.match(next.out, /TOOK/, next.out);
  assert.ok(await gone(stubborn.pid));
});

test('the environment is given back only once its servers have stopped, so the run that waited finds the ports closed', async () => {
  const a = checkout();
  const lock = lockIn(a);
  // A server that takes a second and a half to stop after it is asked to (": next dev" is its command line).
  const slow = spawn('bash', ['-c', `: next dev; trap 'sleep 1.5; exit 0' TERM; while :; do sleep 0.2; done`], { detached: true, stdio: 'ignore' });
  slow.unref();
  started.push(slow.pid);
  await sh(a, lock, `scout_lock_take 0 3200 8080 9099; scout_lock_add ${slow.pid}`);
  const began = Date.now();
  assert.equal((await sh(a, lock, 'scout_lock_release')).status, 0);
  assert.ok(!alive(slow.pid), 'gone by the time the release returns');
  assert.ok(Date.now() - began >= 1000);
  assert.ok(!existsSync(lock));
});
