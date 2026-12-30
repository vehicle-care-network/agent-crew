#!/usr/bin/env bash
# Starts the app under test (`next dev` on the port crew.json names), waits until it answers and warms the
# pages most flows start from. start-env.sh runs it once the emulators are up and seeded; record.sh runs it
# again when the app has stopped answering mid-run (the dev server died, or was stopped), and Scout's agent
# may too. An app this script started earlier is stopped first, so the port is free.
#
# Needs the .env.local start-env.sh wrote. The app never sees the run's credentials, whoever calls this.
#
# Usage: .crew/scripts/scout/start-app.sh      (from the repo root, after start-env.sh)
set -euo pipefail

OUT="${SCOUT_OUT:-scout-out}"
cfg() { node -e 'const c=require(process.cwd()+"/.github/agents/crew.json").scout||{};const v=c[process.argv[1]];process.stdout.write(v==null?"":Array.isArray(v)?v.join(" "):typeof v==="object"?Object.entries(v).map(([k,x])=>k+"="+x).join("\n"):String(v))' "$1"; }
APP_PORT="${SCOUT_APP_PORT:-$(cfg port)}"
READY_PATH="$(cfg readyPath)"
mkdir -p "$OUT"

if ! grep -q '^# scout-env' .env.local 2>/dev/null; then
  echo "[ScoutEnv] No .env.local written by Scout here; run start-env.sh first." >&2
  exit 1
fi

if [ -f "$OUT/next-dev.pid" ]; then
  old=$(cat "$OUT/next-dev.pid")
  if kill -TERM -- "-$old" 2>/dev/null || kill -TERM "$old" 2>/dev/null; then
    echo "[ScoutEnv] Stopped the app that was running (pid $old)"
    for _ in $(seq 1 10); do kill -0 "$old" 2>/dev/null || break; sleep 1; done
  fi
  rm -f "$OUT/next-dev.pid"
  # The log of the run that ended is kept: it says why the app stopped answering.
  [ -f "$OUT/next-dev.log" ] && mv "$OUT/next-dev.log" "$OUT/next-dev.$(date +%s).log"
fi
rm -f "$OUT/next-dev.exit"

set -a; . ./.env.local; set +a
# A heap cap that leaves room for Chromium, the emulators and Scout's agent (heap-cap.mjs says why), so
# `next dev` restarts itself before the kernel kills it for memory. One the repo set is kept.
cap=$(node "$(dirname "$0")/heap-cap.mjs" 2>/dev/null || true)
if [ -n "$cap" ]; then
  export NODE_OPTIONS="${NODE_OPTIONS:+$NODE_OPTIONS }--max-old-space-size=${cap% *}"
  echo "[ScoutEnv] Next dev's heap is capped at ${cap% *} MB of the ${cap#* } MB this computer has, so it restarts itself before memory runs out"
fi
# Job control gives the server its own process group, so stop-env.sh can stop the whole tree. The shell
# around `next dev` writes how it ended to next-dev.exit, for record.sh to say when the app goes down.
set -m
env -u CLAUDE_CODE_OAUTH_TOKEN -u ANTHROPIC_API_KEY -u GH_TOKEN -u GITHUB_TOKEN -u ACTIONS_ID_TOKEN_REQUEST_TOKEN -u ACTIONS_ID_TOKEN_REQUEST_URL \
  bash -c 'npx next dev -p "$1"; echo "$?" > "$2"' next-dev "$APP_PORT" "$OUT/next-dev.exit" > "$OUT/next-dev.log" 2>&1 &
echo $! > "$OUT/next-dev.pid"
# Part of what keeps this checkout's Scout environment taken (env-lock.sh), and of what the next run stops
# if this one is killed before it can.
. "$(dirname "$0")/env-lock.sh"
scout_lock_add "$(cat "$OUT/next-dev.pid")"

for _ in $(seq 1 240); do
  # Its own server has stopped (its port was taken, most often): an app that answers there now is someone
  # else's, with other code and other data, and "is up" would send the run on to test that one.
  if ! scout_server_alive "$OUT/next-dev.pid"; then
    echo "::error::[ScoutEnv] Scout's app stopped while it was starting, so nothing of this run's answers on port ${APP_PORT}. If the log below says the address is in use, something else on this computer has the port: stop it, then run Scout again. Last lines of $OUT/next-dev.log:" >&2
    tail -40 "$OUT/next-dev.log" >&2
    exit 1
  fi
  if curl -s -o /dev/null "http://localhost:${APP_PORT}${READY_PATH}"; then
    echo "[ScoutEnv] Next dev server is up"
    # The first request to a route compiles it; warm the pages most flows start from so tests don't time out on that.
    for p in $(cfg warm); do curl -s -o /dev/null "http://localhost:${APP_PORT}${p}" || true; done
    exit 0
  fi
  sleep 1
done
echo "[ScoutEnv] Next dev server did not come up in 240s. Last lines of $OUT/next-dev.log:" >&2
tail -40 "$OUT/next-dev.log" >&2
exit 1
