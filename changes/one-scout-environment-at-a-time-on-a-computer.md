- **Two Scout runs on one computer no longer test against each other's app and data.** Scout's app and
  emulators listen on fixed ports under one emulator project. An Agent HQ installed on a person's computer
  runs every mission's Scout there, and when two overlapped, the second's `next dev` and emulators failed
  to start (`EADDRINUSE`, "port taken") while `start-env.sh` still said "is up" and "Ready": that only
  meant the port answered. The second run then tested the first PR's code, emptied the emulators under
  the first run's flows, both changed the same seeded missions, sign-in took three times as long and
  timed out, and the second lost the app when the first stopped it. An agent that started the environment
  to try a flow had the same effect on a Scout run, and a `firebase` that crashed left the Firestore
  emulator's java process on its port for good, so every later run failed to start. Now `start-env.sh`
  takes the environment before starting anything (`scripts/scout/env-lock.sh`) and `stop-env.sh` gives it
  back, once its servers have stopped and their ports are free. Run again in the same checkout, `start-env.sh`
  stops that checkout's own app and emulators and starts them again. On a person's computer a second run waits for the first, up to 20 minutes (`SCOUT_ENV_WAIT`);
  elsewhere it ends at once. What a killed run left behind is stopped by the next run, the emulator's java
  process included, and every run script stops an environment its agent left up. A port held by anything
  else ends the run with the port, the process holding it and how to free it; a server of the run's own
  that stops while starting ends the start at once, with the reason, instead of after the full wait.
