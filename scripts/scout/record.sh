#!/usr/bin/env bash
# The recorded run: every Scout spec, once, against the app as it stands. The verdict HQ and the PR comment
# show comes from this run, so it must be about the app's code and never about whether the app was up.
#
# `next dev` can stop answering in the middle of a run (it restarts itself when memory runs short, and
# Scout's agent has a shell). A flow that then fails with "connection refused" on its first page says
# nothing about the code, and reported as a failed flow it sends someone to fix a bug that isn't there.
# So the app is checked before the run, and started again when it is down. Flows that still failed only
# because the app wasn't answering are run once more on an app that is: a first page refused, or a console
# showing the app's requests refused after the page loaded, which then fails on a timed-out check, or (when
# `next dev` went down during the run) a page whose only error is a script cut off mid-restart. Every flow
# that failed runs again (not only those), so a flow that failed beside them for the same outage gets its
# second run too; the flows that passed don't, as a second full set compiles every route again and fills
# `next dev`'s heap at about the same point. The second run starts on a fresh `next dev` (start-app.sh,
# even when the app answers), and its results are merged over the first run's (second-pass.mjs), so the
# report still shows every flow. On the second run the console and cut-off rules count only when `next dev`
# went down during it (it logged a restart, was started again, ended, or isn't answering after the run): a
# flow that fails again on an app that stayed up is reported as failed. If flows still failed only for the
# app going down, the run is reported as broken (not as failed flows): the reason goes to
# $SCOUT_OUT/broke.txt, the results are set aside as results.unreachable.json, and this exits 1. Whenever
# flows fail, next-dev.log's restart lines are printed, so the run's log says whether the app restarted
# under them.
#
# A run that leaves no results at all (Playwright killed, or a spec that fails to load) is broken too: what
# Playwright printed (playwright.log) and the app's last lines are shown, it is run once more (not after a
# load error, which would only repeat), and if it still has nothing the reason (the signal, or Playwright's
# own load error) goes to broke.txt.
#
# Before the flows, the seeds run again (seed.sh), so the run starts from the data the specs were written
# against and not from what Scout's agent left behind.
#
# The flows run with Scout's .env.local loaded (the emulator hosts and demo project id, as the seeds have).
# Env: SCOUT_OUT, SCOUT_BASE_URL, SCOUT_ONLY_GREP (only the flows HQ asked to re-run), CREW_DIR,
# PR_NUMBER and SCOUT_REUSED (for seed.sh).
# Usage: .crew/scripts/scout/record.sh      (from the repo root, after start-env.sh)
set -uo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
OUT="${SCOUT_OUT:-scout-out}"
cfg() { node -e 'const c=require(process.cwd()+"/.github/agents/crew.json").scout||{};const v=c[process.argv[1]];process.stdout.write(v==null?"":String(v))' "$1"; }
BASE="${SCOUT_BASE_URL:-http://localhost:${SCOUT_APP_PORT:-$(cfg port)}}"
READY="${BASE}$(cfg readyPath)"
CONFIG="${CREW_DIR:-.crew}/playwright.scout.config.ts"
export SCOUT_BASE_URL="$BASE"
rm -f "$OUT/broke.txt" "$OUT/results.unreachable.json"

answers() { curl -s -o /dev/null --max-time 10 "$READY"; }

# What `next dev` logs when it restarts itself (near its heap cap, or for a changed config) or runs out of heap.
RESTART='approaching the used memory threshold|heap out of memory|Reached heap limit|[Rr]estarting the server'
restart_lines() { grep -sE "$RESTART" "$OUT/next-dev.log" | tail -3; }
print_restarts() {
  local lines
  lines=$(restart_lines)
  if [ -n "$lines" ]; then sed 's/^/[Scout] next-dev.log: /' <<<"$lines"; else echo "[Scout] next-dev.log has no restart line"; fi
}
# Which `next dev` is running, how often its server has come up ("Ready in", printed again each time it
# restarts its server, even when no restart line says why) and how often it logged a restart, taken before a
# run as pid:readies:restarts; went_down compares it after.
app_mark() { echo "$(cat "$OUT/next-dev.pid" 2>/dev/null):$(grep -sc 'Ready in' "$OUT/next-dev.log"):$(grep -scE "$RESTART" "$OUT/next-dev.log")"; }
# Whether `next dev` went down during the run that began at mark $1: its server came up again or it logged a
# restart, it was started again, it ended, or it isn't answering now.
went_down() { [ "$(app_mark)" != "$1" ] || [ -s "$OUT/next-dev.exit" ] || ! answers; }
# The restart lines logged since mark $1. A `next dev` started again since (another pid) has a log of its own,
# all of it since the mark (start-app.sh sets the old one aside).
restarts_since() {
  local n=${1##*:}
  [ "$(cat "$OUT/next-dev.pid" 2>/dev/null)" = "${1%%:*}" ] || n=0
  grep -sE "$RESTART" "$OUT/next-dev.log" | tail -n +$((n + 1))
}

# Why the app went down, as far as this computer can tell, so a failure names its cause: how `next dev`
# ended (start-app.sh writes its exit status), or that it is still running with its server gone (Next's
# own process stays when the kernel kills its server), whether the kernel killed something for memory
# (oom_kill in the cgroup's memory.events), and how much memory is left.
why_down() {
  local pid code cg
  pid=$(cat "$OUT/next-dev.pid" 2>/dev/null || true)
  code=$(cat "$OUT/next-dev.exit" 2>/dev/null || true)
  if [ -n "$code" ]; then
    if [ "$code" -gt 128 ] 2>/dev/null; then
      echo "[Scout] next dev exited with status $code (killed by SIG$(kill -l $((code - 128)) 2>/dev/null || echo "NAL $((code - 128))"))"
    else
      echo "[Scout] next dev exited with status $code"
    fi
  elif [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then
    echo "[Scout] next dev (pid $pid) is still running, but its server isn't answering"
  else
    echo "[Scout] next dev isn't running, and how it ended wasn't recorded"
  fi
  cg="/sys/fs/cgroup$(sed -n 's/^0:://p' /proc/self/cgroup 2>/dev/null)"
  if [ -r "${cg%/}/memory.events" ]; then
    echo "[Scout] ${cg%/}/memory.events (oom_kill above 0: the kernel killed a process for lack of memory):"
    sed 's/^/    /' "${cg%/}/memory.events"
  fi
  if command -v free >/dev/null 2>&1; then
    echo "[Scout] Memory now (free -m):"
    free -m | sed 's/^/    /'
  fi
}

# Leaves the app answering, or returns 1. $1 says when it was found down, for the log.
ensure_app() {
  answers && return 0
  echo "[Scout] The app isn't answering at $BASE ($1). Last lines of $OUT/next-dev.log:"
  tail -80 "$OUT/next-dev.log" 2>/dev/null || true
  # Next restarting itself near its heap cap says so; such a line above the tail still names the cause.
  print_restarts
  # A dev server restarting itself is back within seconds; starting a second one beside it would take its port.
  for _ in $(seq 1 20); do
    sleep 3
    if answers; then echo "[Scout] The app is answering again on its own"; return 0; fi
  done
  why_down
  echo "[Scout] Starting the app again"
  bash "$HERE/start-app.sh"
}

broke() {
  echo "$1" > "$OUT/broke.txt"
  [ -f "$OUT/results.json" ] && mv "$OUT/results.json" "$OUT/results.unreachable.json"
  echo "::error::[Scout] $1"
  exit 1
}

# Failed flows are results, so Playwright's exit status alone doesn't stop the run; it is kept for
# broken-run.mjs, which says why a run left no results. $1 narrows the run to the flows it matches
# (SCOUT_ONLY_GREP when empty); $2 is where Playwright writes this run's screenshots and videos (the
# config's outputDir when empty), which it empties first.
run_flows() {
  rm -f "$OUT/results.json"
  mkdir -p "$OUT"
  local args=(test -c "$CONFIG") grep="${1:-${SCOUT_ONLY_GREP:-}}"
  if [ -n "$grep" ]; then
    echo "Re-running only: $grep"
    args+=(--grep "$grep")
  fi
  [ -n "${2:-}" ] && args+=(--output "$2")
  # The specs run under the app's emulator environment, as the seeds do (seed.sh): a spec that imports the
  # repo's scripts/scout/fixtures.mjs to read what its flow wrote needs the emulator hosts and the demo
  # project id, or its guard exits before any test. Only Scout's own .env.local (dummy values) is loaded.
  (
    if grep -q '^# scout-env' .env.local 2>/dev/null; then set -a; . ./.env.local; set +a; fi
    export SCOUT_BASE_URL="$BASE"
    npx playwright "${args[@]}"
  ) 2>&1 | tee "$OUT/playwright.log"
  local code=${PIPESTATUS[0]}
  echo "[Scout] Playwright exited with $code"
  [ "$code" -ne 0 ] && print_restarts
  local why
  why=$(SCOUT_OUT="$OUT" node "$HERE/broken-run.mjs" "$code")
  [ -z "$why" ] && return 0
  echo "[Scout] The run left no results: $why"
  echo "[Scout] Last lines of $OUT/playwright.log:"
  tail -40 "$OUT/playwright.log" 2>/dev/null || true
  echo "[Scout] Last lines of $OUT/next-dev.log:"
  tail -40 "$OUT/next-dev.log" 2>/dev/null || true
  BROKEN_WHY="$why"
  return 1
}

# run_flows (with its arguments), once more when the first run left no results; a second empty run is a
# broken run. A spec that fails to load (results.mjs `brokenRun`: "Playwright couldn't load the flows")
# fails the same way again, so that is broken at once.
run_recorded() {
  run_flows "$@" && return 0
  case "$BROKEN_WHY" in
    "Playwright couldn't load the flows"*) broke "Scout's recorded run left no results: $BROKEN_WHY. See playwright.log in the run's log." ;;
  esac
  echo "[Scout] Running the flows once more"
  ensure_app "after a run with no results" || broke "Scout's recorded run left no results ($BROKEN_WHY), and the app under test then wasn't answering at $BASE and couldn't be started again; see playwright.log and next-dev.log in the run's log."
  run_flows "$@" && return 0
  broke "Scout's recorded run left no results, twice: $BROKEN_WHY. See playwright.log in the run's log."
}

# The titles of the flows that failed only because the app wasn't answering, one per line. `--console` also
# counts the app going away after a flow's page loaded (results.mjs `unreachable`, byConsole), `--cut-off` a
# page whose only error is a script cut off mid-restart (cutOff).
unreachable() { SCOUT_OUT="$OUT" node "$HERE/unreachable.mjs" "$@"; }

ensure_app "before the recorded run" || broke "The app under test wasn't answering at $BASE before the flows ran, and couldn't be started again. Nothing was tested; see next-dev.log in the run's log."
# Scout's agent has run the specs, and a flow that saves has changed the data the others read: the recorded
# run starts from the seeded data again, and so does the re-run below.
echo "[Scout] Seeding again for the recorded run"
bash "$HERE/seed.sh" || echo "::warning::[Scout] A seed failed before the recorded run; flows that read its data may fail for that"
mark=$(app_mark)
run_recorded
how="--console"
went_down "$mark" && how="--console --cut-off"
down=$(unreachable $how)
if [ -n "$down" ]; then
  echo "[Scout] $(wc -l <<<"$down" | tr -d ' ') flow(s) failed only because the app wasn't answering; running every flow that failed again, on a fresh next dev:"
  sed 's/^/  - /' <<<"$down"
  # The first pass is set aside, and the second merged over it, so the flows that passed stay in the report.
  first="$OUT/first-pass"
  rm -rf "$first" && mkdir -p "$first"
  cp "$OUT/results.json" "$first/"
  [ -f "$OUT/steps.json" ] && cp "$OUT/steps.json" "$first/"
  retry=$(SCOUT_OUT="$OUT" node "$HERE/second-pass.mjs" grep)
  # Started again even when it answers: a `next dev` that restarted itself for memory is back, but its heap
  # fills again as the second pass compiles routes. A fresh one starts empty, with its pages warmed.
  answers || why_down
  echo "[Scout] Starting the app again for the second run"
  bash "$HERE/start-app.sh" || broke "The app under test stopped answering at $BASE during the flows, and couldn't be started again. Nothing was tested; see next-dev.log in the run's log."
  bash "$HERE/seed.sh" || echo "::warning::[Scout] A seed failed before the second recorded run; flows that read its data may fail for that"
  mark=$(app_mark)
  # Its own output folder: Playwright empties the one it writes to, and the first pass's videos are there.
  run_recorded "$retry" "$OUT/results-again"
  SCOUT_OUT="$OUT" node "$HERE/second-pass.mjs" merge "$first" || echo "::warning::[Scout] The second run couldn't be merged with the first; the report shows only the flows run again"
  how=""
  went_down "$mark" && how="--console --cut-off"
  down=$(unreachable $how)
  if [ -n "$down" ]; then
    # Taken before ensure_app, which may start the app again and set this log aside. Only this run's: a
    # restart the first run logged didn't cause this one's outage.
    restart=$(restarts_since "$mark" | tail -1)
    ensure_app "during the second recorded run" || true
    broke "The app under test stopped answering at $BASE during the flows, twice (\"$(head -1 <<<"$down")\" failed only because of that${restart:+; next-dev.log: $restart}). That is Scout's environment going down, not a failed flow; see next-dev.log in the run's log."
  fi
fi
exit 0
