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
#
# An agent on the web (`"access": "web"`, agents/WEB.md) runs in a sandbox HQ makes for it, with AGENT_ACCESS=web
# in the environment: no checkout, no GH_TOKEN, and stand-ins for the Claude credential and HQ's token (the
# sandbox's firewall holds the real ones). Of PARAMS it gets mission_id, agent, task, feedback, previous_url and
# `product` (the product's name, for its brief). It runs with web search and page reading, and no shell.
AGENT=$(jq -r '.agent // empty' <<<"${PARAMS:-{\}}")
[[ "$AGENT" =~ ^[a-z][a-z0-9]{1,19}$ ]] || { echo "::error::[Custom] The request names no defined agent (agent: '${AGENT}')"; exit 1; }
DEFINED_AGENT=1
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

# ---- What it works with
# The definition says (`access`), and HQ made the sandbox to match before this script started. The two must
# agree, both ways: web tools never run beside the code, and never beside a token, whatever started the run.
ACCESS=$(def .access)
if [ "$ACCESS" = web ]; then
  [ "${AGENT_ACCESS:-}" = web ] || die "$TITLE works on the web, and this run was started with the code. An agent on the web only runs in the sandbox Agent HQ makes for one (no code, no credentials): this Agent HQ predates them"
  [ ! -e .git ] && [ -z "${GH_TOKEN:-}" ] && [ -z "${GITHUB_TOKEN:-}" ] || die "$TITLE works on the web, but this run has the code or a GitHub token. An agent on the web runs only where there is neither"
else
  [ "${AGENT_ACCESS:-code}" = code ] || die "$TITLE works in the code, and this run was started for the web, where there is none"
fi
WEB=""
[ "$ACCESS" != web ] || WEB=1

AGENT_NAME="$AGENT"
AGENT_TASK=$(param task)
AGENT_FEEDBACK=$(param feedback)
export AGENT_NAME AGENT_TASK AGENT_FEEDBACK

# ---- Read the request
if [ -n "$WEB" ]; then
  say "On the web: no code in this sandbox"
  # No crew.json here to render the briefs from: the ones this agent reads get the product's name, and no repo
  # notes. Any other placeholder fails the run, as it does for every brief: a hole would send the agent guessing.
  PRODUCT=$(param product)
  PRODUCT="${PRODUCT:-${GITHUB_REPOSITORY#*/}}" node -e '
    const fs = require("fs");
    for (const file of process.argv.slice(1)) {
      const unknown = [];
      const out = fs.readFileSync(file, "utf8").replace(/\{\{\s*([\w.:-]+)\s*\}\}/g, (whole, key) => (key === "product" ? process.env.PRODUCT : key.startsWith("notes:") ? "" : (unknown.push(key), whole)));
      if (unknown.length) { console.error("[CrewSetup] " + file + " uses " + unknown.join(", ") + ": an agent on the web has no repo to read them from. Its brief can use only {{product}}"); process.exit(1); }
      fs.writeFileSync(file, out);
    }' ".crew/agents/$AGENT/$(def .responsibility)" .crew/agents/CONTRACT.md .crew/agents/WEB.md 2>agent-render.err || { FAIL_REASON=$(head -1 agent-render.err); cat agent-render.err >&2; exit 1; }
  rm -f agent-render.err
else
  BRANCH=$(param branch)
  if [ -n "$BRANCH" ]; then
    checkout_branch "$BRANCH"
    say "On the mission's branch $BRANCH"
  else
    say "On $(git rev-parse --abbrev-ref HEAD)"
  fi
  crew_render
fi
mkdir -p agent-out
# What it was given: the approved design, its own earlier version, and what agents before it left.
fetch_in() {
  local url="$1" as="$2" what="$3"
  [ -n "$url" ] || return 0
  mkdir -p agent-in
  curl -fsSL --max-time 60 "$url" -o "agent-in/$as" || die "Couldn't fetch $what from HQ"
  say "Given $what (agent-in/$as)"
}
if [ -n "$WEB" ]; then
  # It has no shell to read its environment with: the request and the owner's notes are files. Nothing else
  # of the mission's is given to an agent on the web, whatever the request carries.
  mkdir -p agent-in
  printf '%s\n' "$AGENT_TASK" > agent-in/task.md
  [ -z "$AGENT_FEEDBACK" ] || printf '%s\n' "$AGENT_FEEDBACK" > agent-in/feedback.md
else
  upstream_fetch
  fetch_in "$(param mock_url)" mock.html "the approved design"
fi
fetch_in "$(param previous_url)" previous.md "its earlier $DOC"
heartbeat_start ""
# The model: your choice for this agent in HQ, else AGENT_MODEL_<NAME>, else the definition's.
MODEL=$(node "$HQ_MJS" model "$AGENT" --gemini 2>/dev/null || true)
env_model="AGENT_MODEL_$(tr '[:lower:]' '[:upper:]' <<<"$AGENT")"
MODEL="${MODEL:-${!env_model:-$(def .model)}}"

# ---- The agent works
VOICE=$(def .character.voice)
PROMPT=$(printf 'You are %s. Follow your brief in .crew/agents/%s/%s, and the rules every defined agent works by in .crew/agents/CONTRACT.md.\nMISSION_ID: %s\nAGENT_NAME: %s\nYour document is called "%s".\nThe request is in the environment variable AGENT_TASK; the owner'"'"'s notes on your earlier versions, when there are any, in AGENT_FEEDBACK.\n' \
  "$TITLE" "$AGENT" "$(def .responsibility)" "$MISSION_ID" "$AGENT" "$(def .produces.title)")
if [ -n "$WEB" ]; then
  PROMPT=$(printf 'You are %s. You work on the web: read .crew/agents/WEB.md first, which says what that means and wins over the other two where they differ. Then follow your brief in .crew/agents/%s/%s, and the rules every defined agent works by in .crew/agents/CONTRACT.md.\nMISSION_ID: %s\nAGENT_NAME: %s\nYour document is called "%s".\nThe request is in agent-in/task.md; the owner'"'"'s notes on your earlier versions, when there are any, in agent-in/feedback.md.\n' \
    "$TITLE" "$AGENT" "$(def .responsibility)" "$MISSION_ID" "$AGENT" "$(def .produces.title)")
fi
[ -z "$VOICE" ] || PROMPT="$PROMPT"$'\n'"How you write: $VOICE"
[ -n "$WEB" ] || PROMPT="$PROMPT"$'\n'"$(upstream_note)"
if dry_run; then
  say "DRY_RUN: a canned document instead of running Claude"
  printf '# Dry run\n\nNothing was planned.\n' > agent-out/document.md
  echo "Dry run: nothing was decided." > agent-out/summary.md
elif [ -n "$WEB" ]; then
  # Search, pages and its own files. No shell, no sub-agents, no MCP servers: nothing that runs a command or
  # reaches past what is listed, even if a page talks it into trying. A tool that isn't allowed is refused when
  # Claude asks for it (nobody is there to approve it); the ones that could do harm are taken away outright, and
  # a Claude Code that can be given its whole tool list (--tools) has nothing else at all.
  WEB_TOOLS=WebSearch,WebFetch,Read,Write,Edit,Glob,Grep
  only=()
  # Read whole before it is searched: under pipefail, a grep that stops at its first match can end `claude`
  # with a broken pipe, and the run would go on without the list.
  claude_help=$(claude --help 2>/dev/null || true)
  if grep -q -- '--tools' <<<"$claude_help"; then only=(--tools "$WEB_TOOLS"); fi
  CLAUDE_MINUTES=$(def .limits.minutes) run_agent "$DOC" "$PROMPT" "$MODEL" "$(def .limits.turns)" "$WEB_TOOLS" \
    --disallowedTools "Bash,BashOutput,KillShell,KillBash,Task,Agent,NotebookEdit,Skill,Workflow,RemoteTrigger,SendMessage,CronCreate,CronDelete" --strict-mcp-config ${only[@]+"${only[@]}"}
else
  CLAUDE_MINUTES=$(def .limits.minutes) run_agent "$DOC" "$PROMPT" "$MODEL" "$(def .limits.turns)" Bash,Read,Write,Edit,Glob,Grep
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
# From the web, Markdown alone: HQ shows no page written from what the internet said.
if [ -z "$WEB" ] && [ -s agent-out/page.html ]; then
  cp agent-out/page.html "agent-out/$DOC.html"
  page=$(node "$HQ_MJS" upload "$MISSION_ID" "agent-out/$DOC.html")
fi
summary=$(head -c 1200 agent-out/summary.md 2>/dev/null || true)
# Its questions for the owner: agent-out/decisions.json as HQ shows multiple choice from, else plain text
# (decisions.md, or the JSON written out). What was passed over, and why, goes to the run's log.
decisions=$(node .crew/scripts/agents/decisions.mjs agent-out || true)
hq_report "$(jq -n --arg a "$AGENT" --arg n "$DOC" --arg p "$pathname" --arg g "$page" --arg s "$summary" --arg d "$decisions" \
  '{agent:$a,type:"artifact",name:$n,pathname:$p,page:$g,summary:$s,decisions:$d}')"
say "Done."
