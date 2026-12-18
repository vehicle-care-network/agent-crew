// node --test scripts/scout/start-env.test.mjs
// start-env.sh and stop-env.sh end to end, with stand-ins for the emulators and `next dev` (each just
// answers on its port), so two checkouts can be started on the same ports the way two Scout runs on one
// computer are.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const made = [];
after(() => made.forEach(({ root, env }) => spawnSync('bash', [join(here, 'stop-env.sh')], { cwd: root, env })));

const freePort = () =>
  new Promise((resolve) => {
    const s = createServer();
    s.listen(0, 'localhost', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });

const answers = `import { createServer } from 'node:http';
export const listen = (port) => createServer((_, res) => res.end('ok')).listen(port, 'localhost');`;

/** A repo Scout can start: crew.json, a base seed, and stand-ins for firebase-tools and next. */
function checkout(ports, lock) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'scout-start-')));
  const file = (path, text, exec) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
    if (exec) chmodSync(join(root, path), 0o755);
  };
  file('.github/agents/crew.json', JSON.stringify({ scout: { port: ports.app, readyPath: '/', warm: [], env: {}, blockHosts: [], fakesPort: 4690 } }));
  file('scripts/scout/seed.mjs', "console.log('[ScoutSeed] seeded');");
  file('stand-in/answers.mjs', answers);
  file('stand-in/firebase.mjs', `import { readFileSync } from 'node:fs';
import { listen } from './answers.mjs';
const { emulators } = JSON.parse(readFileSync('firebase.scout.json', 'utf8'));
listen(emulators.firestore.port); listen(emulators.auth.port);`);
  file('stand-in/firebase-stops.mjs', "console.log('Error: Could not start Authentication Emulator, port taken.'); process.exit(1);");
  file('node_modules/.bin/next', `#!/usr/bin/env node
if (process.env.STAND_IN_APP_STOPS) { console.error('Error: listen EADDRINUSE: address already in use'); process.exit(1); }
const { createServer } = require('node:http');
createServer((_, res) => res.end('ok')).listen(Number(process.argv[process.argv.indexOf('-p') + 1]), 'localhost');`, true);
  const env = {
    ...process.env,
    CI: '',
    HQ_TMP: '',
    SCOUT_ENV_LOCK: lock,
    SCOUT_RUN_PID: '',
    SCOUT_APP_PORT: String(ports.app),
    SCOUT_FS_PORT: String(ports.fs),
    SCOUT_AUTH_PORT: String(ports.auth),
    SCOUT_FIREBASE: `node ${join(root, 'stand-in/firebase.mjs')}`,
  };
  made.push({ root, env });
  const run = (script, more = {}) => {
    const r = spawnSync('bash', [join(here, script)], { cwd: root, encoding: 'utf8', env: { ...env, ...more }, timeout: 120 * 1000 });
    return { status: r.status, out: r.stdout + r.stderr };
  };
  return { root, start: (more) => run('start-env.sh', more), stop: () => run('stop-env.sh') };
}
const answersOn = (port) => spawnSync('curl', ['-s', '-o', '/dev/null', '--max-time', '2', `http://localhost:${port}`]).status === 0;
const freed = (port) => { for (let i = 0; i < 40 && answersOn(port); i++) spawnSync('sleep', ['0.1']); return !answersOn(port); };

test('two checkouts on the same ports: the second never starts against the first, and starts once the first has stopped', async () => {
  const ports = { app: await freePort(), fs: await freePort(), auth: await freePort() };
  const lock = join(realpathSync(mkdtempSync(join(tmpdir(), 'scout-lock-'))), 'env.lock');
  const [first, second] = [checkout(ports, lock), checkout(ports, lock)];

  const a = first.start();
  assert.equal(a.status, 0, a.out);
  assert.match(a.out, new RegExp(`\\[ScoutEnv\\] Ready at http://localhost:${ports.app}`));
  assert.match(readFileSync(join(lock, 'owner'), 'utf8'), new RegExp(`^dir=${first.root}\\n`));

  const b = second.start();
  assert.equal(b.status, 1, b.out);
  assert.match(b.out, new RegExp(`Another run has Scout's app and emulators up on this computer \\(started from ${first.root}\\)`));
  assert.doesNotMatch(b.out, /is up|Ready at|seeded/);
  assert.ok(!existsSync(join(second.root, '.env.local')), 'nothing of the second was started or written');
  // The run script stops whatever a failed start left (scout.sh's exit trap): that must not touch the first.
  second.stop();
  assert.ok(answersOn(ports.app) && answersOn(ports.fs) && answersOn(ports.auth), "the first run's servers are still up");

  assert.match(first.stop().out, /\[ScoutEnv\] Stopped/);
  assert.ok(!existsSync(lock));
  assert.ok(freed(ports.app) && freed(ports.fs) && freed(ports.auth), 'stop-env.sh stopped its servers');

  const again = second.start();
  assert.equal(again.status, 0, again.out);
  assert.match(readFileSync(join(lock, 'owner'), 'utf8'), new RegExp(`^dir=${second.root}\\n`));
  second.stop();
});

test('on a person’s computer the second run waits for the first instead of failing', async () => {
  const ports = { app: await freePort(), fs: await freePort(), auth: await freePort() };
  const lock = join(realpathSync(mkdtempSync(join(tmpdir(), 'scout-lock-'))), 'env.lock');
  const [first, second] = [checkout(ports, lock), checkout(ports, lock)];
  assert.equal(first.start().status, 0);
  // The first run ends three seconds in.
  spawnSync('bash', ['-c', `(sleep 3; cd "${first.root}" && SCOUT_ENV_LOCK="${lock}" bash "${join(here, 'stop-env.sh')}") >/dev/null 2>&1 &`]);
  const b = second.start({ HQ_TMP: join(second.root, 'tmp') });
  assert.equal(b.status, 0, b.out);
  assert.match(b.out, /They share ports, so this run waits for it to finish, up to 20 minutes/);
  assert.match(b.out, new RegExp(`\\[ScoutEnv\\] Ready at http://localhost:${ports.app}`));
  second.stop();
});

test('a port something else holds ends the start with what holds it, before anything is started', async () => {
  const ports = { app: await freePort(), fs: await freePort(), auth: await freePort() };
  const lock = join(realpathSync(mkdtempSync(join(tmpdir(), 'scout-lock-'))), 'env.lock');
  const repo = checkout(ports, lock);
  // Someone else's server on the Firestore emulator's port: a child process, as this one is busy in spawnSync.
  const holder = spawnSync('bash', ['-c', `node -e "require('node:http').createServer((q,s)=>s.end('x')).listen(${ports.fs},'localhost')" >/dev/null 2>&1 & echo $!`], { encoding: 'utf8' }).stdout.trim();
  try {
    for (let i = 0; i < 40 && !answersOn(ports.fs); i++) spawnSync('sleep', ['0.1']);
    const r = repo.start();
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, new RegExp(`Port ${ports.fs} is already in use on this computer`));
    assert.match(r.out, /it won't test against someone else's/);
    assert.doesNotMatch(r.out, /is up|Ready at/);
    assert.ok(!existsSync(join(repo.root, '.env.local')));
    assert.ok(!existsSync(lock), 'it started nothing, so the environment is free for the next run');
  } finally {
    spawnSync('kill', [holder]);
  }
});

test('emulators or an app of its own that stop while starting end the start at once, with the reason', async () => {
  const ports = { app: await freePort(), fs: await freePort(), auth: await freePort() };
  const lock = join(realpathSync(mkdtempSync(join(tmpdir(), 'scout-lock-'))), 'env.lock');
  const repo = checkout(ports, lock);

  const began = Date.now();
  const noEmulators = repo.start({ SCOUT_FIREBASE: `node ${join(repo.root, 'stand-in/firebase-stops.mjs')}` });
  assert.equal(noEmulators.status, 1, noEmulators.out);
  assert.match(noEmulators.out, /Firestore emulator stopped while it was starting/);
  assert.match(noEmulators.out, /something else on this computer is running Firebase emulators for project demo-scout: stop it, then run Scout again/);
  assert.match(noEmulators.out, /port taken/);
  assert.doesNotMatch(noEmulators.out, /is up|Ready at/);
  assert.ok(Date.now() - began < 30 * 1000, 'not after the two-minute wait');
  repo.stop();
  assert.ok(!existsSync(lock));

  const noApp = repo.start({ STAND_IN_APP_STOPS: '1' });
  assert.equal(noApp.status, 1, noApp.out);
  assert.match(noApp.out, new RegExp(`Scout's app stopped while it was starting, so nothing of this run's answers on port ${ports.app}`));
  assert.match(noApp.out, /EADDRINUSE/);
  assert.doesNotMatch(noApp.out, /Next dev server is up|Ready at/);
  repo.stop();
  assert.ok(!existsSync(lock) && freed(ports.fs) && freed(ports.auth), 'the failed start left nothing running');
});

test('started a second time in the same checkout, it keeps its emulators and is ready again; with them gone, it starts over', async () => {
  const ports = { app: await freePort(), fs: await freePort(), auth: await freePort() };
  const lock = join(realpathSync(mkdtempSync(join(tmpdir(), 'scout-lock-'))), 'env.lock');
  const repo = checkout(ports, lock);
  const pid = (name) => readFileSync(join(repo.root, 'scout-out', `${name}.pid`), 'utf8').trim();
  assert.equal(repo.start().status, 0);
  const [emulators, app] = [pid('emulators'), pid('next-dev')];

  const second = repo.start();
  assert.equal(second.status, 0, second.out);
  assert.match(second.out, /The emulators this checkout started earlier are still up; keeping them/);
  assert.match(second.out, new RegExp(`\\[ScoutEnv\\] Ready at http://localhost:${ports.app}`));
  assert.equal(pid('emulators'), emulators, 'the same emulators');
  assert.notEqual(pid('next-dev'), app, 'the app is started again, as start-app.sh always did');

  // Its emulators stopped since (they crashed, say): the next start is a first start, app included.
  spawnSync('kill', ['-TERM', '--', `-${emulators}`]);
  assert.ok(freed(ports.fs) && freed(ports.auth));
  const third = repo.start();
  assert.equal(third.status, 0, third.out);
  assert.doesNotMatch(third.out, /keeping them/);
  assert.match(third.out, /Firestore emulator is up[\s\S]*Auth emulator is up[\s\S]*Ready at/);
  assert.notEqual(pid('emulators'), emulators);

  repo.stop();
  assert.ok(!existsSync(lock));
  assert.ok(!answersOn(ports.app) && !answersOn(ports.fs) && !answersOn(ports.auth), 'stopped by the time stop-env.sh returns');
});

test('a run whose agent started the environment and left it up stops it when the run ends', { skip: spawnSync('which', ['jq']).status !== 0 && 'needs jq' }, async () => {
  const ports = { app: await freePort(), fs: await freePort(), auth: await freePort() };
  const lock = join(realpathSync(mkdtempSync(join(tmpdir(), 'scout-lock-'))), 'env.lock');
  const repo = checkout(ports, lock);
  symlinkSync(join(here, '../..'), join(repo.root, '.crew'));
  // A run script as bolt.sh is one: common.sh, then the agent, which here tries a flow and never stops the app.
  const run = `AGENT=bolt; . .crew/scripts/run/common.sh; bash .crew/scripts/scout/start-env.sh; grep -c "^run=$$\\$" "${lock}/owner"; exit 3`;
  const env = { ...made.at(-1).env, GITHUB_REPOSITORY: 'someone/somewhere', GH_TOKEN: 'none', PARAMS: '{}' };
  delete env.SCOUT_RUN_PID;
  const r = spawnSync('bash', ['-c', run], { cwd: repo.root, encoding: 'utf8', env, timeout: 120 * 1000 });
  assert.equal(r.status, 3, r.stdout + r.stderr);
  assert.match(r.stdout, /\[ScoutEnv\] Ready at/);
  assert.match(r.stdout, /^1$/m, 'the environment names the run that started it');
  assert.ok(!existsSync(lock), 'the environment was given back');
  assert.ok(freed(ports.app) && freed(ports.fs) && freed(ports.auth), 'nothing of it is left running');
});
