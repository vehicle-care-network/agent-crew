#!/usr/bin/env bash
# The data Scout's flows were written against: the kept flows' seeds (core and features), this PR's own
# (`pr-<n>-*`), and, when the specs came back from the previous run, the seeds that came with them.
# Seeds are idempotent: each puts its documents back as the spec expects them, so running them again undoes
# what a flow saved. scout.sh runs this once the emulators are up; record.sh runs it again just before the
# recorded run, so that run starts from this data and not from what Scout's agent left behind (a flow
# that saves changes the document the read-only flows then open).
#
# Every seed runs even if one fails; the script exits 1 if any did.
#
# A PR seed may add to the shared `settings/*` docs but never shrink them: shared-docs.mjs snapshots that
# collection after the committed seeds, and after each PR seed puts back any array entry or document the
# seed dropped (a `settings/repos` set to one repo hides every other repo from the core flows), with a
# warning naming the seed.
#
# Env: PR_NUMBER (0 or unset outside a PR), SCOUT_REUSED (true when the specs came from the previous run).
# Usage: .crew/scripts/scout/seed.sh      (from the repo root, after start-env.sh)
set -euo pipefail

PR="${PR_NUMBER:-0}"
HERE="$(cd "$(dirname "$0")" && pwd)"
rc=0
shared="$(mktemp)"
trap 'rm -f "$shared"' EXIT
set -a; . ./.env.local; set +a
for f in e2e/scout/core/_seed/*.mjs e2e/scout/features/_seed/*.mjs; do
  [ -f "$f" ] || continue
  echo "[Scout] Seeding $f"; node "$f" || rc=1
done
node "$HERE/shared-docs.mjs" snapshot "$shared" || true
pr_seed() { echo "[Scout] Seeding $1"; node "$1" || rc=1; node "$HERE/shared-docs.mjs" restore "$shared" "$1" || true; }
# This PR's own seeds run whether its specs came back from HQ or were committed on its branch.
for f in e2e/scout/_seed/*.mjs; do
  [ -f "$f" ] || continue
  case "$(basename "$f")" in
    "pr-$PR-"*) pr_seed "$f" ;;
    *) [ "${SCOUT_REUSED:-}" != true ] || pr_seed "$f" ;;
  esac
done
exit "$rc"
