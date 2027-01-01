#!/usr/bin/env bash
# Patch in a sandbox: `.github/workflows/agent-patch.yml` as one script. See common.sh for the environment.
# PARAMS: { mission_id, pr_number, reason: review|qa|build|conflicts|request, instructions, round }.
# HQ cloned the PR's branch; Patch fixes on it and pushes with the App's token.
AGENT=patch
cd "$(dirname "$0")/../../.." && . .crew/scripts/run/common.sh

PR_NUMBER=$(param pr_number)
[ -n "$PR_NUMBER" ] || die "No PR number in the request"
PATCH_REASON=$(param reason); PATCH_REASON="${PATCH_REASON:-review}"
INSTRUCTIONS=$(param instructions)
export PR_NUMBER PATCH_REASON INSTRUCTIONS

# ---- Find the PR's branch
case "$PATCH_REASON" in review|qa|build|conflicts|request) ;; *) die "Unknown reason '$PATCH_REASON'" ;; esac
load_pr "$PR_NUMBER"
BRANCH=$(jq -r .head.ref pr.json)
BASE=$(jq -r .base.ref pr.json)
# On its own, Patch only touches the crew's agent/* branches. A request you sent from HQ, including
# resolving conflicts, may target a developer's branch in this repo (never a fork).
if [ "$PATCH_REASON" != request ] && [ "$PATCH_REASON" != conflicts ]; then
  case "$BRANCH" in agent/*) ;; *) die "Patch only fixes agent/* branches, not $BRANCH" ;; esac
fi
say "PR #$PR_NUMBER on $BRANCH (base $BASE), reason $PATCH_REASON"
checkout_branch "$BRANCH"
unshallow
mkdir -p agent-out

# ---- Merge the base in: merge it without committing, before the crew is set up, so a branch that predates
# the crew's config gets it from the base. Clean parts are staged; conflicted files keep their markers for
# Patch to resolve (listed in agent-out/conflicts.txt). Always for conflicts; for qa and build only when the
# branch is behind its base, since a stale branch fails flows and checks the base has already fixed, and no
# conflict ever triggers the merge on its own. A branch already up to date is left as it is.
if [ "$PATCH_REASON" = conflicts ] || [ "$PATCH_REASON" = qa ] || [ "$PATCH_REASON" = build ]; then
  git fetch -q origin "$BASE"
  if [ "$PATCH_REASON" = conflicts ] || ! git merge-base --is-ancestor "origin/$BASE" HEAD; then
    [ "$PATCH_REASON" = conflicts ] || say "$BRANCH is behind origin/$BASE; merging it in so this round has the base's fixes"
    git "${GIT_AS[@]}" merge --no-ff --no-commit "origin/$BASE" || true
    git diff --name-only --diff-filter=U > agent-out/conflicts.txt
    say "Conflicted files:"; cat agent-out/conflicts.txt
    # No MERGE_HEAD means there was nothing to merge (conflicts, but the base is already in) or the merge
    # stopped before it began (a dirty tree, for example); say which.
    if [ ! -f .git/MERGE_HEAD ]; then
      if git merge-base --is-ancestor "origin/$BASE" HEAD; then say "origin/$BASE is already merged in"
      else say "Merging origin/$BASE into $BRANCH failed; this round runs without the base's changes"; fi
    fi
  else
    say "origin/$BASE is already merged in"
  fi
fi

# A conflicted crew file (crew.json, a brief's notes) can't set the crew up: render.mjs and install_deps
# read crew.json, and the markers would land in the briefs. Set up from the PR's side of each (the base's
# when the PR deleted it), then put the conflicted file back as it was for Patch to resolve.
held=$(mktemp -d)
if [ -s agent-out/conflicts.txt ]; then
  while IFS= read -r f; do
    case "$f" in .github/agents/*) [ -f "$f" ] || continue ;; *) continue ;; esac
    mkdir -p "$held/$(dirname "$f")" && cp -p "$f" "$held/$f"
    git show ":2:$f" > "$f" 2>/dev/null || git show ":3:$f" > "$f" 2>/dev/null || cp -p "$held/$f" "$f"
    say "$f is conflicted: setting the crew up from the PR's side of it, then putting the conflict back"
  done < agent-out/conflicts.txt
fi
crew_render
install_deps
cp -pR "$held/." . && rm -rf "$held"
heartbeat_start ""
# Gemini waits for the Radar and Iris trial (docs/gemini-trial.md): a Gemini choice from HQ falls back to Claude.
MODEL=$(pick_model)

# ---- Scout's own flows: the specs Scout wrote for this PR live in HQ, not in the repo, and its comment
# quotes each error cut short, so Patch could not read the flow that failed. They go to
# agent-out/scout-specs/ (never committed) for Patch to read, to tell a wrong flow from wrong code.
if [ "$PATCH_REASON" = qa ] && ! dry_run; then
  specs=$(mktemp -d)
  if (cd "$specs" && node "$OLDPWD/$HQ_MJS" specs-pull >/dev/null) && [ -d "$specs/e2e/scout" ]; then
    rm -rf agent-out/scout-specs && mv "$specs/e2e/scout" agent-out/scout-specs
    say "Scout's own specs for this PR are in agent-out/scout-specs"
  else
    say "No specs from Scout's last run on this PR"
  fi
  rm -rf "$specs"
fi

# ---- Patch fixes
# Documents the crew's defined agents left on this mission (a plan from the architect, say): into agent-in/.
upstream_fetch
PROMPT=$(printf 'Follow the brief in .crew/briefs/PATCH.md.\nPR_NUMBER: %s\nPATCH_REASON: %s\nINSTRUCTIONS: %s\nMISSION_ID: %s\n' "$PR_NUMBER" "$PATCH_REASON" "$INSTRUCTIONS" "$MISSION_ID")
PROMPT="$PROMPT"$'\n'"$(upstream_note)"
if dry_run; then
  say "DRY_RUN: a canned change instead of running Claude"
  echo "Dry run $(date -u +%FT%TZ)" > DRY_RUN.txt
  echo "Dry run: nothing was fixed." > agent-out/summary.md
else
  run_agent "$PATCH_REASON" "$PROMPT" "$MODEL" 150 Bash,Read,Write,Edit,Glob,Grep
fi

# A step only a person can take ends the run here, before anything is committed (common.sh).
needs_person

# ---- An amendment to the PR's description: no agent may edit a description, so when Iris's point is
# about it, Patch writes the change to agent-out/pr-amendment.md and it goes on the PR as a comment with
# the marker Iris reads as part of the description (briefs/IRIS.md).
amended=
if [ -s agent-out/pr-amendment.md ]; then
  if dry_run; then
    say "DRY_RUN: would comment this amendment to the description on #$PR_NUMBER:"; cat agent-out/pr-amendment.md
  else
    printf '<!-- pr-amendment -->\n**Amendment to the description** (Patch can'"'"'t edit it):\n\n%s\n' "$(cat agent-out/pr-amendment.md)" \
      | gh api -X POST "repos/$GITHUB_REPOSITORY/issues/$PR_NUMBER/comments" -F body=@- >/dev/null \
      || die "Couldn't comment the amendment to the description on #$PR_NUMBER (Patch's token needs to comment on pull requests)"
    say "Commented an amendment to the description on #$PR_NUMBER"
  fi
  amended=1
fi

# ---- Push the fixes and tell HQ
# Patch found Scout's own flow wrong, not the code (agent-out/flow-wrong.json, checked below). Decided
# before the lesson, which would otherwise be a change to commit and hide the report. Only on a round
# that changed nothing else: with a code change or a merge to commit, the report isn't sent, so the
# lesson stays.
git add -A
flow_wrong=
# Or the red flows need no change at all, only a new verdict (agent-out/rerun.json: `only`, `why`): the
# verdict Patch was sent with is stale (Scout's own reading of the results has since been fixed, say, a
# test.fail() flow counted as failed), the flow broke on Scout's environment going down under it (a
# refused or cut-off page Scout's own outage check missed), or the flow only timed out in Scout's run and
# passes in Patch's (briefs/PATCH.md says when), and the flow and the code are both right. Patch can't
# fix that and must not edit the flow, so the same report asks HQ to re-run Scout on those flows, with an
# adjustment that starts with the marker pieces.sh knows: Scout changes nothing and its edits go back.
# Keep this string in step with the copy in scripts/scout/pieces.sh (adjusted_specs), scout/PROMPT.md and
# the test in scripts/scout/pieces.test.mjs: if they differ, a re-run keeps Scout's core-spec edits again.
RERUN_AS_IS="Run again as it is, changing nothing:"
names_ok='.only | type == "array" and length > 0 and length <= 10 and all(type == "string" and length > 0 and (test("\n") | not))'
if [ "$PATCH_REASON" = qa ] && [ ! -f .git/MERGE_HEAD ] && git diff --cached --quiet; then
  if jq -e "($names_ok) and (.adjust | type == \"string\" and length > 0)" agent-out/flow-wrong.json >/dev/null 2>&1; then
    flow_wrong=1
  elif jq -e "($names_ok) and (.why | type == \"string\" and length > 0)" agent-out/rerun.json >/dev/null 2>&1; then
    jq --arg m "$RERUN_AS_IS" '{only, adjust: "\($m) \(.why)"}' agent-out/rerun.json > agent-out/flow-wrong.json
    flow_wrong=1
  fi
fi
# Patch's lesson from this failure joins the crew's lessons, so Bolt doesn't make it again. A wrong
# flow of Scout's is no lesson for the code, so it has none.
# One file per lesson (.github/agents/lessons/), never a line added to a shared file: two PRs that each
# appended to LESSONS.md conflicted with each other. The name is this round's, so a later round adds its own.
if [ -s agent-out/lesson.md ] && [ -z "$flow_wrong" ]; then
  mkdir -p .github/agents/lessons
  cp agent-out/lesson.md ".github/agents/lessons/$(date -u +%Y-%m-%d)-pr${PR_NUMBER}-$(git rev-parse --short HEAD).md"
fi
rm -rf agent-out/lesson.md
git add -A
# A merge with no file changes is still a commit worth pushing (it records the base as merged).
# With nothing to change, Patch's summary says why (often: the PR is right and the failure is elsewhere).
# HQ gets that as the failure, not the bare line, so it doesn't send Patch back to the same PR.
if [ ! -f .git/MERGE_HEAD ] && git diff --cached --quiet; then
  # The red flows are Scout's own and wrong, not the code: Patch can't change them (they live in HQ),
  # so HQ re-runs Scout on those flows with Patch's adjustment (Scout's `only` and `adjust`) instead of
  # sending Patch back. A HQ that refuses the report gets the failure below, as before.
  if [ -n "$flow_wrong" ]; then
    FAIL_REASON="Patch made no changes: $(tr '\n' ' ' < agent-out/summary.md 2>/dev/null | head -c 360 || true)"
    say "Scout's own flow is wrong, not the code: asking HQ to re-run Scout on $(jq -r '.only | join("; ")' agent-out/flow-wrong.json)"
    hq_report "$(jq -c --arg s "$(head -c 1500 agent-out/summary.md 2>/dev/null || true)" '{agent:"patch",type:"flowWrong",only:(.only | join("\n")),adjust:(.adjust[0:2000]),summary:$s}' agent-out/flow-wrong.json)"
    say "Done."
    exit 0
  fi
  # The amendment was the whole fix (Iris's only point was the description): nothing to push, and HQ
  # sends Iris back as after any fix.
  if [ -n "$amended" ]; then
    hq_report "$(jq -n --arg s "$(head -c 1500 agent-out/summary.md 2>/dev/null || true)" '{agent:"patch",type:"fixed",summary:$s}')"
    say "Done: amended the description, no code to change."
    exit 0
  fi
  why=$(tr '\n' ' ' < agent-out/summary.md 2>/dev/null | head -c 360 || true)
  [ -z "$why" ] || FAIL_REASON="Patch made no changes: $why"
  die "${FAIL_REASON:-Patch made no changes}"
fi
left=$(git diff --cached --name-only -z | xargs -0 -r grep -l -E '^(<<<<<<<|>>>>>>>) ' 2>/dev/null || true)
[ -z "$left" ] || die "Conflict markers are still in: $left"
case "$PATCH_REASON" in
  qa) msg='Address QA failures' ;;
  build) msg='Fix the build' ;;
  conflicts) msg="Merge $BASE and resolve conflicts" ;;
  request) msg='Make the requested change' ;;
  *) msg='Address review feedback' ;;
esac
git "${GIT_AS[@]}" commit -q -m "$msg" -m "Agent HQ mission $MISSION_ID"
push_branch "$BRANCH"
# After a conflicts pass HQ is told which files conflicted: the resolution is the only new work on the PR,
# so Iris reads those and Scout re-runs the flows in them, not the whole PR again. An HQ that doesn't know
# the field ignores it.
conflicted='[]'
if [ "$PATCH_REASON" = conflicts ] && [ -s agent-out/conflicts.txt ]; then conflicted=$(head -n 30 agent-out/conflicts.txt | jq -R . | jq -sc 'map(select(length > 0))'); fi
hq_report "$(jq -n --arg s "$(head -c 1500 agent-out/summary.md 2>/dev/null || true)" --argjson c "$conflicted" '{agent:"patch",type:"fixed",summary:$s} + (if ($c | length) > 0 then {conflicted:$c} else {} end)')"
say "Done."
