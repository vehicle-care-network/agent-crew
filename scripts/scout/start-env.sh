#!/usr/bin/env bash
# Boots a repo's app the way Scout tests it: the checked-out code under `next dev`, wired to Firebase
# emulators on a demo-* project, with the repo's base seed loaded. Nothing it starts can reach staging or
# production: demo-* projects exist only inside the emulator, the apps use the emulator whenever the
# emulator hosts are set, and no third-party keys are provided, so those integrations fail closed.
#
# A third party the app can't do without in a test gets a fake (scripts/scout/fakes.mjs): a local stand-in
# that answers the calls the app makes. Definitions come from Agent HQ's Fakes page (pulled into
# $SCOUT_OUT/fakes/hq/ before this script, by `hq.mjs fakes-pull`) and from the repo's own
# .github/scout/fakes/<name>.json, which wins by name. Each fake's variables go into .env.local after the
# repo's, and the real hosts it replaces are blocked on CI like `blockHosts`.
#
# Repo settings come from .github/agents/crew.json, key "scout":
#   port        the port the app must run on (some apps hard-code their own origin)
#   readyPath   a path that answers once `next dev` is up (e.g. "/login" or "/")
#   warm        paths to request once so their first compile doesn't eat a test's timeout
#   env         extra env vars the app needs, dummy values only
#   firebaseRules  true when the repo has firestore.rules the emulator should load
#   blockHosts  hostnames to blackhole on CI (endpoints that need no key must still be unreachable). Never
#               on a person's own computer (an Agent HQ installed there): see where they are blocked below
#   fakesPort   the first fake's port (default 4600); each next fake, by name, takes the next port
# The repo provides scripts/scout/seed.mjs (base seed) and scripts/scout/fixtures.mjs (guarded helpers).
#
# Usage: .crew/scripts/scout/start-env.sh      (from the repo root)
# Locally, pick free ports so Scout runs beside your own dev emulators:
#   SCOUT_APP_PORT=3100 SCOUT_FS_PORT=18080 SCOUT_AUTH_PORT=19099 .crew/scripts/scout/start-env.sh
# Stop everything with .crew/scripts/scout/stop-env.sh.
set -euo pipefail

OUT="${SCOUT_OUT:-scout-out}"
PROJECT="${SCOUT_PROJECT:-demo-scout}"
cfg() { node -e 'const c=require(process.cwd()+"/.github/agents/crew.json").scout||{};const v=c[process.argv[1]];process.stdout.write(v==null?"":Array.isArray(v)?v.join(" "):typeof v==="object"?Object.entries(v).map(([k,x])=>k+"="+x).join("\n"):String(v))' "$1"; }
APP_PORT="${SCOUT_APP_PORT:-$(cfg port)}"
FS_PORT="${SCOUT_FS_PORT:-8080}"
AUTH_PORT="${SCOUT_AUTH_PORT:-9099}"
mkdir -p "$OUT"

# One Scout environment at a time on a computer (env-lock.sh says why and how). It is taken before anything
# starts; then nothing may answer on its ports, since whatever did would not be this run's, and "is up"
# below only means "the port answers". On a person's own computer (an Agent HQ installed there gives each
# run HQ_TMP) the holder is usually another mission's Scout, which finishes in minutes, so this run waits
# for it. A runner made for this run has nobody to wait for.
. "$(dirname "$0")/env-lock.sh"
ENV_WAIT="${SCOUT_ENV_WAIT:-$([ -n "${HQ_TMP:-}" ] && echo 1200 || echo 0)}"
scout_lock_take "$ENV_WAIT" "$APP_PORT" "$FS_PORT" "$AUTH_PORT" || exit 1
# Started again in the same checkout (an agent trying a flow a second time): its emulators and fakes stay
# as they are while they still run on the same ports, as they always did (a second firebase could not
# start there, and the first went on answering); start-app.sh starts the app again by itself. When they
# no longer run, or the ports changed, what the earlier start left is stopped and this is a first start.
KEEP=""
if [ -n "$SCOUT_ENV_HELD" ]; then
  if scout_server_alive "$OUT/emulators.pid" && scout_lock_same_ports "$APP_PORT" "$FS_PORT" "$AUTH_PORT"; then
    KEEP=1
    echo "[ScoutEnv] The emulators this checkout started earlier are still up; keeping them"
  else
    scout_lock_restart "$APP_PORT" "$FS_PORT" "$AUTH_PORT"
    rm -f "$OUT/next-dev.pid" "$OUT/emulators.pid" "$OUT/fakes.pid"
  fi
fi
# Refused, it has started nothing, so the environment goes straight back.
[ -n "$KEEP" ] || scout_ports_free "$ENV_WAIT" "$APP_PORT" "$FS_PORT" "$AUTH_PORT" || { scout_lock_release; exit 1; }

# The fakes this run uses, each with its port, written to $OUT/fakes/plan.json.
fakes() { SCOUT_OUT="$OUT" node "$(dirname "$0")/fakes.mjs" "$@"; }
SCOUT_APP_URL="http://localhost:${APP_PORT}" SCOUT_FAKES_PORT="${SCOUT_FAKES_PORT:-$(cfg fakesPort)}" fakes plan

if [ -f .env.local ] && ! grep -q '^# scout-env' .env.local; then
  echo "[ScoutEnv] .env.local already exists and was not written by Scout; refusing to overwrite it." >&2
  exit 1
fi

{
  cat <<EOF
# scout-env: written by the crew's start-env.sh. Dummy values only; points everything at emulators.
NEXT_PUBLIC_FIREBASE_API_KEY=scout-dummy-key
NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN=${PROJECT}.firebaseapp.com
NEXT_PUBLIC_FIREBASE_PROJECT_ID=${PROJECT}
NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET=${PROJECT}.appspot.com
NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID=000000000000
NEXT_PUBLIC_FIREBASE_APP_ID=1:000000000000:web:scout
FIRESTORE_EMULATOR_HOST=localhost:${FS_PORT}
FIREBASE_AUTH_EMULATOR_HOST=localhost:${AUTH_PORT}
NEXT_PUBLIC_FIRESTORE_EMULATOR_HOST=localhost:${FS_PORT}
NEXT_PUBLIC_FIREBASE_AUTH_EMULATOR_HOST=localhost:${AUTH_PORT}
NEXT_TELEMETRY_DISABLED=1
EOF
  # The repo's own variables; APP_PORT is substituted so origins follow the chosen port.
  cfg env | sed "s/\${APP_PORT}/${APP_PORT}/g"
  # `cfg` ends without a newline: without this one, the first fake's variable is glued onto the repo's last.
  echo
  # Last, so a fake's address wins over a dummy the repo set for the same variable.
  fakes env
} > .env.local

if [ "$(cfg firebaseRules)" = true ]; then
  # Gitignored, but the emulator needs it to start. The emulator does not enforce indexes.
  [ -f firestore.indexes.json ] || echo '{ "indexes": [], "fieldOverrides": [] }' > firestore.indexes.json
  firestore='"firestore": { "rules": "firestore.rules", "indexes": "firestore.indexes.json" },'
else
  firestore=''
fi
# Scout's own emulator config, so the repo's firebase.json (if any) and its ports are left alone.
cat > firebase.scout.json <<EOF
{
  ${firestore}
  "emulators": {
    "singleProjectMode": true,
    "ui": { "enabled": false },
    "firestore": { "port": ${FS_PORT} },
    "auth": { "port": ${AUTH_PORT} }
  }
}
EOF

wait_for() { # url, label, log, seconds, [pid file of the server this run started for it]
  for _ in $(seq 1 "$4"); do
    # Its own server has stopped: nothing will come up, and whatever answers there isn't this run's. Said
    # now, with the usual reason on a shared computer, instead of after the full wait (or never, when
    # another run's server answered on the port).
    if [ -n "${5:-}" ] && ! scout_server_alive "$5"; then
      echo "::error::[ScoutEnv] $2 stopped while it was starting. If the log below says a port is taken, or that several emulator suites run for one project, something else on this computer is running Firebase emulators for project $PROJECT: stop it, then run Scout again. Last lines of $3:" >&2
      tail -40 "$3" >&2
      exit 1
    fi
    if curl -s -o /dev/null "$1"; then echo "[ScoutEnv] $2 is up"; return 0; fi
    sleep 1
  done
  echo "[ScoutEnv] $2 did not come up in $4s. Last lines of $3:" >&2
  tail -40 "$3" >&2
  exit 1
}

# The real services behind the fakes are blocked too: a call that slips past a fake must fail, not book.
hosts="$(cfg blockHosts) $(fakes hosts)"
if [ -n "${CI:-}" ] && [ -n "${hosts// /}" ]; then
  # The block is runner-wide (/etc/hosts), so it would also cut off Scout itself: the evidence manifest is
  # how HQ learns the verdict (a blocked HQ leaves the mission "Scout is testing" forever), and Scout's own
  # agent talks to api.anthropic.com (blocked, every run dies with ECONNREFUSED before testing). Never block
  # either, whatever crew.json says. To keep the app under test from calling Claude, leave ANTHROPIC_API_KEY
  # out of scout.env instead: Scout's environment never sets it.
  hq_host="$(node -e 'const u=process.env.AGENT_HQ_URL;process.stdout.write(u?new URL(u).hostname:"no-agent-hq")')"
  keep=""
  for h in $hosts; do
    case "$h" in
      "$hq_host")
        echo "::warning::[ScoutEnv] Not blocking $h: it is Agent HQ, and Scout reports there. Remove it from scout.blockHosts in crew.json." ;;
      *.anthropic.com|anthropic.com|claude.ai|*.claude.ai)
        echo "::warning::[ScoutEnv] Not blocking $h: Scout's own agent runs on Claude. Remove it from scout.blockHosts in crew.json; the app can't call Claude without ANTHROPIC_API_KEY, which Scout never sets." ;;
      *) keep="$keep $h" ;;
    esac
  done
  # /etc/hosts is only Scout's to edit on a runner made for this run (a sandbox, a GitHub Actions runner). An
  # Agent HQ on a person's own computer runs the crew there with CI set (HQ gives each of those runs its
  # own folder, HQ_TMP): the line would stay in that person's /etc/hosts after the run and cut the host off
  # for everything they do, and `sudo` asks for a password nobody is there to type, which ended the run.
  # There, and on any runner where sudo would ask, the hosts stay reachable, as when a person runs this
  # script by hand: the app still has no key for them, so only calls that need none get through.
  if [ -n "${keep# }" ]; then
    if [ -n "${HQ_TMP:-}" ]; then
      echo "[ScoutEnv] Not blocking${keep}: this run is on a person's own computer, and blocking would edit its /etc/hosts"
    elif ! sudo -n true 2>/dev/null; then
      echo "::warning::[ScoutEnv] Not blocking${keep}: sudo needs a password here, so /etc/hosts can't be edited"
    else
      echo "[ScoutEnv] Blocking on this runner:${keep}"
      for h in $keep; do echo "0.0.0.0 $h"; done | sudo tee -a /etc/hosts >/dev/null
    fi
  fi
fi

fake_urls="$(fakes urls)"
if [ -n "$fake_urls" ]; then
  if [ -z "$KEEP" ] || ! scout_server_alive "$OUT/fakes.pid"; then
    set -m
    fakes serve > "$OUT/fakes.log" 2>&1 &
    echo $! > "$OUT/fakes.pid"
    scout_lock_add "$(cat "$OUT/fakes.pid")"
  fi
  for u in $fake_urls; do wait_for "$u" "Fake at ${u%/__fake/health}" "$OUT/fakes.log" 20; done
fi

# firebase-tools 15 needs Java 21+. With an older JDK locally, override: SCOUT_FIREBASE="npx --yes firebase-tools@13.35.1"
FIREBASE="${SCOUT_FIREBASE:-npx --yes firebase-tools@15}"
# Job control gives each background server its own process group, so stop-env.sh can stop the whole tree.
set -m
if [ -z "$KEEP" ]; then
  $FIREBASE emulators:start --only firestore,auth --project "$PROJECT" --config firebase.scout.json \
    > "$OUT/emulators.log" 2>&1 &
  echo $! > "$OUT/emulators.pid"
  scout_lock_add "$(cat "$OUT/emulators.pid")"
fi
wait_for "http://localhost:${FS_PORT}" "Firestore emulator" "$OUT/emulators.log" 120 "$OUT/emulators.pid"
# Its java process is in a group of its own, so it is written down too: stop-env.sh stops it by pid.
scout_lock_add_firestore "$FS_PORT"
wait_for "http://localhost:${AUTH_PORT}" "Auth emulator" "$OUT/emulators.log" 60 "$OUT/emulators.pid"

set -a; . ./.env.local; set +a
node scripts/scout/seed.mjs

# The app itself, in its own script: record.sh starts it again when it stops answering mid-run.
SCOUT_OUT="$OUT" SCOUT_APP_PORT="$APP_PORT" bash "$(dirname "$0")/start-app.sh"

# Checked once more that what answers is this run's own: a server of its own that stopped while the rest
# started (something took its port after the check above) would leave this run on someone else's app or
# data without a word.
for name in emulators next-dev; do
  if ! scout_server_alive "$OUT/$name.pid"; then
    echo "::error::[ScoutEnv] Scout's own ${name/next-dev/app} stopped while the environment was starting, so what answers on its port is not this run's: something else on this computer took the port. Last lines of $OUT/$name.log:" >&2
    tail -20 "$OUT/$name.log" >&2 || true
    exit 1
  fi
done
echo "[ScoutEnv] Ready at http://localhost:${APP_PORT} (project $PROJECT)"
