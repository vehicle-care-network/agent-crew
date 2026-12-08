#!/usr/bin/env bash
# The data Scout's flows were written against: the kept flows' seeds (core and features), this PR's own
# (`pr-<n>-*`), and, when the specs came back from the previous run, the seeds that came with them.
# Seeds are idempotent: each puts its documents back as the spec expects them, so running them again undoes
# what a flow saved. scout.sh runs this once the emulators are up; record.sh runs it again just before the
# recorded run, so that run starts from this data and not from what Scout's agent left behind (a flow
# that saves changes the document the read-only flows then open).
#
# Every seed runs even if one fails; the script exits 1 if any did. With SCOUT_SEED_FAILURES set (scout.sh,
# before Scout's agent), a seed under e2e/scout/_seed/ that fails is Scout's own and the agent can fix it:
# its name and last lines go to that file instead, and only a core or features seed failing exits 1.
#
# A PR seed may add to the shared `settings/*` docs but never shrink them: shared-docs.mjs snapshots that
# collection after the committed seeds, and after each PR seed puts back any array entry or document the
# seed dropped (a `settings/repos` set to one repo hides every other repo from the core flows), with a
# warning naming the seed.
#
# Env: PR_NUMBER (0 or unset outside a PR), SCOUT_REUSED (true when the specs came from the previous run),
# SCOUT_SEED_FAILURES (optional, see above).
# Usage: .crew/scripts/scout/seed.sh      (from the repo root, after start-env.sh)
set -euo pipefail

PR="${PR_NUMBER:-0}"
HERE="$(cd "$(dirname "$0")" && pwd)"
rc=0
LOG=$(mktemp)
shared="$(mktemp)"
trap 'rm -f "$LOG" "$shared"' EXIT
[ -z "${SCOUT_SEED_FAILURES:-}" ] || : > "$SCOUT_SEED_FAILURES"
set -a; . ./.env.local; set +a
seed() { echo "[Scout] Seeding $1"; node "$1" 2>&1 | tee "$LOG"; }
for f in e2e/scout/core/_seed/*.mjs e2e/scout/features/_seed/*.mjs; do
  [ -f "$f" ] || continue
  seed "$f" || rc=1
done
node "$HERE/shared-docs.mjs" snapshot "$shared" || true
# Scout's own seeds for this PR (from HQ or committed on its branch). Whether or not one fails, what it
# dropped from the shared settings docs is put back.
own() {
  if ! seed "$1"; then
    if [ -n "${SCOUT_SEED_FAILURES:-}" ]; then
      { echo "== $1"; tail -20 "$LOG"; echo; } >> "$SCOUT_SEED_FAILURES"
      echo "::warning::[Scout] $1 failed; Scout's agent is asked to fix it (see $SCOUT_SEED_FAILURES)"
    else
      rc=1
    fi
  fi
  node "$HERE/shared-docs.mjs" restore "$shared" "$1" || true
}
# This PR's own seeds run whether its specs came back from HQ or were committed on its branch.
for f in e2e/scout/_seed/*.mjs; do
  [ -f "$f" ] || continue
  case "$(basename "$f")" in
    "pr-$PR-"*) own "$f" ;;
    *) [ "${SCOUT_REUSED:-}" != true ] || own "$f" ;;
  esac
done
exit "$rc"
