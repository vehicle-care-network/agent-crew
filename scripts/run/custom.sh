#!/usr/bin/env bash
# A defined agent in a sandbox: any agent under the crew's `agents/<name>/`, run from its definition
# (agents/README.md). There is one script for all of them and no workflow: HQ starts it with the agent's
# name in the request. See common.sh for the environment.
# PARAMS: { mission_id, agent, task, feedback, mock_url, previous_url, artifacts, branch }.
#   agent         the defined agent to run (the folder name under agents/)
#   mock_url      the design the owner approved, when there is one
#   previous_url  this agent's own earlier document, when the owner sent notes on it (`feedback`)
#   artifacts     documents earlier defined agents left on the mission (common.sh `upstream_fetch`)
#   branch        the mission's branch when it already has a pull request; else the default branch
# The agent writes under agent-out/ only (agents/CONTRACT.md); its document goes to HQ, never to git.
AGENT=$(jq -r '.agent // empty' <<<"${PARAMS:-{\}}")
[[ "$AGENT" =~ ^[a-z][a-z0-9]{1,19}$ ]] || { echo "::error::[Custom] The request names no defined agent (agent: '${AGENT}')"; exit 1; }
cd "$(dirname "$0")/../../.." && . .crew/scripts/run/common.sh

[ -n "$MISSION_ID" ] || die "No mission_id in the request"
[ -d .crew/agents ] || die "The crew laid into .crew/ has no agents/ folder; this HQ or crew predates defined agents"
# The definition, checked with the same rules HQ uses: a broken one fails here with what to fix.
errs=$(mktemp)
if ! DEF=$(node .crew/scripts/agents/registry.mjs get "$AGENT" .crew/agents 2>"$errs"); then
  FAIL_REASON=$(head -1 "$errs")
  die "${FAIL_REASON:-No agent named $AGENT is defined in the crew}"
fi
rm -f "$errs"
def() { jq -r "$1" <<<"$DEF"; }
TITLE=$(def .title)
KIND=$(def .produces.kind)
DOC=$(def .produces.name)
[ "$KIND" = document ] || die "$TITLE produces a $KIND, which this crew can't run yet"
NAME="$TITLE"

AGENT_NAME="$AGENT"
AGENT_TASK=$(param task)
AGENT_FEEDBACK=$(param feedback)
export AGENT_NAME AGENT_TASK AGENT_FEEDBACK

# ---- Read the request
BRANCH=$(param branch)
if [ -n "$BRANCH" ]; then
  checkout_branch "$BRANCH"
  say "On the mission's branch $BRANCH"
else
  say "On $(git rev-parse --abbrev-ref HEAD)"
fi
crew_render
mkdir -p agent-out
# What it was given: the approved design, its own earlier version, and what agents before it left.
fetch_in() {
  local url="$1" as="$2" what="$3"
  [ -n "$url" ] || return 0
  mkdir -p agent-in
  curl -fsSL --max-time 60 "$url" -o "agent-in/$as" || die "Couldn't fetch $what from HQ"
  say "Given $what (agent-in/$as)"
}
upstream_fetch
fetch_in "$(param mock_url)" mock.html "the approved design"
fetch_in "$(param previous_url)" previous.md "its earlier $DOC"
heartbeat_start ""
# The model: your choice for this agent in HQ, else AGENT_MODEL_<NAME>, else the definition's.
MODEL=$(node "$HQ_MJS" model "$AGENT" 2>/dev/null || true)
env_model="AGENT_MODEL_$(tr '[:lower:]' '[:upper:]' <<<"$AGENT")"
MODEL="${MODEL:-${!env_model:-$(def .model)}}"

# ---- The agent works
VOICE=$(def .character.voice)
PROMPT=$(printf 'You are %s. Follow your brief in .crew/agents/%s/%s, and the rules every defined agent works by in .crew/agents/CONTRACT.md.\nMISSION_ID: %s\nAGENT_NAME: %s\nYour document is called "%s".\nThe request is in the environment variable AGENT_TASK; the owner'"'"'s notes on your earlier versions, when there are any, in AGENT_FEEDBACK.\n' \
  "$TITLE" "$AGENT" "$(def .responsibility)" "$MISSION_ID" "$AGENT" "$(def .produces.title)")
[ -z "$VOICE" ] || PROMPT="$PROMPT"$'\n'"How you write: $VOICE"
PROMPT="$PROMPT"$'\n'"$(upstream_note)"
if dry_run; then
  say "DRY_RUN: a canned document instead of running Claude"
  printf '# Dry run\n\nNothing was planned.\n' > agent-out/document.md
  echo "Dry run: nothing was decided." > agent-out/summary.md
else
  CLAUDE_MINUTES=$(def .limits.minutes) run_claude "$DOC" "$PROMPT" "$MODEL" "$(def .limits.turns)" Bash,Read,Write,Edit,Glob,Grep
fi

# ---- Send the result to HQ
if [ -s agent-out/blocked.md ]; then FAIL_REASON=$(head -c 400 agent-out/blocked.md); die "$TITLE is blocked: $FAIL_REASON"; fi
# Nothing for this agent to do on this mission: HQ sends the mission on as if the agent weren't there.
if [ -s agent-out/skip.md ] && [ ! -s agent-out/document.md ]; then
  [ "$(def .canSkip)" = true ] || die "$TITLE wrote skip.md, but its definition says it can't skip (canSkip: false)"
  reason=$(head -c 500 agent-out/skip.md | tr '\n' ' ')
  say "Nothing to do. $reason"
  hq_report "$(jq -n --arg a "$AGENT" --arg r "$reason" '{agent:$a,type:"skipped",reason:$r}')"
  exit 0
fi
test -s agent-out/document.md || die "$TITLE didn't write agent-out/document.md"
if dry_run; then say "DRY_RUN: would upload agent-out/document.md ($(wc -c < agent-out/document.md) bytes)"; exit 0; fi
# Stored under the document's name, so two agents' files on one mission never collide.
cp agent-out/document.md "agent-out/$DOC.md"
pathname=$(node "$HQ_MJS" upload "$MISSION_ID" "agent-out/$DOC.md")
page=""
if [ -s agent-out/page.html ]; then
  cp agent-out/page.html "agent-out/$DOC.html"
  page=$(node "$HQ_MJS" upload "$MISSION_ID" "agent-out/$DOC.html")
fi
summary=$(head -c 1200 agent-out/summary.md 2>/dev/null || true)
decisions=$(head -c 3000 agent-out/decisions.md 2>/dev/null || true)
hq_report "$(jq -n --arg a "$AGENT" --arg n "$DOC" --arg p "$pathname" --arg g "$page" --arg s "$summary" --arg d "$decisions" \
  '{agent:$a,type:"artifact",name:$n,pathname:$p,page:$g,summary:$s,decisions:$d}')"
say "Done."
