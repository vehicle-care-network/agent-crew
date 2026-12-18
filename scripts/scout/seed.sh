#!/usr/bin/env bash
# The data Scout's flows were written against: the kept flows' seeds (core and features), this PR's own
# (`pr-<n>-*`), and, when the specs came back from the previous run, the seeds that came with them.
# Seeds are idempotent: each puts its documents back as the spec expects them, so running them again undoes
# what a flow saved. scout.sh runs this once the emulators are up; record.sh runs it again just before the
# recorded run, so that run starts from this data and not from what Scout's agent left behind (a flow
# that saves changes the document the read-only flows then open).
#
# Within each folder, seeds run in order of their name without `.mjs`, so `pr-1-a.mjs` runs before
# `pr-1-a-move.mjs` (plain file-name order puts `-` before `.`, and the move seed would then fail on an
# empty emulator, or, over data already there, succeed and have its change overwritten by `pr-1-a.mjs`).
# Every seed runs even if one fails; the ones that failed run once more after all the others (a seed may
# need one in another folder), and the script exits 1, naming them, only if one fails again. With
# SCOUT_SEED_FAILURES set (scout.sh, before Scout's agent), a seed under e2e/scout/_seed/ that fails again
# is Scout's own and the agent can fix it: its name and last lines go to that file instead, and only a core
# or features seed failing again exits 1.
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
LOG=$(mktemp)
shared="$(mktemp)"
trap 'rm -f "$LOG" "$shared"' EXIT
[ -z "${SCOUT_SEED_FAILURES:-}" ] || : > "$SCOUT_SEED_FAILURES"
set -a; . ./.env.local; set +a
# The .mjs files in folder $1, sorted by name without `.mjs`.
in_order() {
  local f
  for f in "$1"/*.mjs; do [ -f "$f" ] || continue; printf '%s\n' "${f%.mjs}"; done | LC_ALL=C sort | sed 's/$/.mjs/'
}
seeds=()
for dir in e2e/scout/core/_seed e2e/scout/features/_seed; do
  while IFS= read -r f; do seeds+=("$f"); done < <(in_order "$dir")
done
pr_seeds=()
# This PR's own seeds run whether its specs came back from HQ or were committed on its branch.
while IFS= read -r f; do
  case "$(basename "$f")" in
    "pr-$PR-"*) pr_seeds+=("$f") ;;
    *) [ "${SCOUT_REUSED:-}" != true ] || pr_seeds+=("$f") ;;
  esac
done < <(in_order e2e/scout/_seed)

# Seeds file $1 (its output also kept in $LOG); after a PR seed, whether or not it failed, puts back what
# it dropped from the shared settings docs.
seed() {
  local rc=0
  node "$1" 2>&1 | tee "$LOG" || rc=1
  case "$1" in e2e/scout/_seed/*) node "$HERE/shared-docs.mjs" restore "$shared" "$1" || true ;; esac
  return "$rc"
}
failed=()
for f in ${seeds[@]+"${seeds[@]}"}; do
  echo "[Scout] Seeding $f"; seed "$f" || failed+=("$f")
done
node "$HERE/shared-docs.mjs" snapshot "$shared" || true
for f in ${pr_seeds[@]+"${pr_seeds[@]}"}; do
  echo "[Scout] Seeding $f"; seed "$f" || failed+=("$f")
done
[ ${#failed[@]} -gt 0 ] || exit 0
echo "[Scout] ${#failed[@]} seed(s) failed; running them again after the others"
still=()
for f in "${failed[@]}"; do
  echo "[Scout] Seeding $f (again)"
  seed "$f" && continue
  case "$f" in
    e2e/scout/_seed/*)
      if [ -n "${SCOUT_SEED_FAILURES:-}" ]; then
        { echo "== $f"; tail -20 "$LOG"; echo; } >> "$SCOUT_SEED_FAILURES"
        echo "::warning::[Scout] $f failed; Scout's agent is asked to fix it (see $SCOUT_SEED_FAILURES)"
        continue
      fi ;;
  esac
  still+=("$f")
done
[ ${#still[@]} -gt 0 ] || exit 0
echo "[Scout] These seeds failed twice: ${still[*]}"
exit 1
