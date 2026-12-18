#!/usr/bin/env bash
# Nova in a sandbox: `.github/workflows/agent-nova.yml` as one script. See common.sh for the environment.
# PARAMS: { mission_id, task, feedback, mock_url, pr_number, draft_agent }. A redesign of an open PR starts
# from that PR's branch (HQ cloned it); everything else from the default branch. The mock goes to HQ, never to git.
#   draft_agent   a defined agent that works on the draft with her (agents/DRAFT.md), such as Penny: it goes
#                 over the mock she drew before the owner sees it, in this run. Empty when there is none.
AGENT=nova
cd "$(dirname "$0")/../../.." && . .crew/scripts/run/common.sh

[ -n "$MISSION_ID" ] || die "No mission_id in the request"
NOVA_PR_NUMBER=$(param pr_number)
NOVA_TASK=$(param task)
NOVA_FEEDBACK=$(param feedback)
NOVA_MOCK_URL=$(param mock_url)
export NOVA_PR_NUMBER NOVA_TASK NOVA_FEEDBACK NOVA_MOCK_URL

# ---- Read the request
if [ -n "$NOVA_PR_NUMBER" ]; then
  load_pr "$NOVA_PR_NUMBER"
  [ "$(jq -r .state pr.json)" = open ] || die "PR #$NOVA_PR_NUMBER is not open"
  ref=$(jq -r .head.ref pr.json)
  rm -f pr.json
  checkout_branch "$ref"
  say "Redesigning PR #$NOVA_PR_NUMBER on $ref"
else
  say "A new design on $(git rev-parse --abbrev-ref HEAD)"
fi

crew_render
# She reads the real components and styles (and their config), not a running app.
install_deps
mkdir -p agent-out
heartbeat_start ""
MODEL=$(pick_model --gemini)

# ---- Nova designs
PROMPT=$(printf 'Follow the brief in .crew/briefs/NOVA.md.\nMISSION_ID: %s\nNOVA_PR_NUMBER: %s\nThe task, feedback and mock link are in the environment variables NOVA_TASK, NOVA_FEEDBACK and NOVA_MOCK_URL.\n' "$MISSION_ID" "$NOVA_PR_NUMBER")
if dry_run; then
  say "DRY_RUN: a canned mock instead of running Claude"
  echo '<!doctype html><title>Dry run</title><h1>Dry run from the sandbox</h1>' > agent-out/mock.html
  echo "Dry run: nothing was designed." > agent-out/notes.md
else
  run_agent mock "$PROMPT" "$MODEL" 60 Bash,Read,Write,Edit,Glob,Grep
fi

# ---- Send the mock to HQ
if [ -s agent-out/blocked.md ]; then FAIL_REASON=$(head -c 400 agent-out/blocked.md); die "Nova is blocked: $FAIL_REASON"; fi
# Nothing to draw (a bug fix, a backend change): HQ sends the mission on to Bolt instead of stopping it.
if [ -s agent-out/no-design.md ] && [ ! -s agent-out/mock.html ]; then
  reason=$(head -c 500 agent-out/no-design.md | tr '\n' ' ')
  say "Nothing to design. $reason"
  hq_report "$(jq -n --arg r "$reason" '{agent:"nova",type:"noDesign",reason:$r}')"
  exit 0
fi
test -s agent-out/mock.html || die "Nova didn't write agent-out/mock.html"
if dry_run; then say "DRY_RUN: would upload agent-out/mock.html ($(wc -c < agent-out/mock.html) bytes)"; exit 0; fi

# ---- A defined agent works on the draft with her (agents/DRAFT.md)
# Penny, say: she puts her words into the mock and marks the ones with alternatives, so the owner opens one
# draft with the design and the copy and picks between her alternatives there. Whatever goes wrong with it,
# the owner still gets Nova's mock as she drew it, and the agent takes its usual turn before the build.
DRAFT='null'
draft_with() {
  local who="$1" def title doc voice model env_model prompt size was skip choices pathname summary
  [[ "$who" =~ ^[a-z][a-z0-9]{1,19}$ ]] || { warn "The request names '$who' to work on the draft, which is no agent's name"; return 0; }
  if ! def=$(node .crew/scripts/agents/registry.mjs get "$who" .crew/agents 2>/dev/null); then warn "No agent named $who is defined in the crew: the draft goes on without it"; return 0; fi
  title=$(jq -r .title <<<"$def")
  [ "$(jq -r '.draft // false' <<<"$def")" = true ] || { warn "$title's definition doesn't say it works on drafts (\"draft\": true): the draft goes on without it"; return 0; }
  doc=$(jq -r .produces.name <<<"$def")
  voice=$(jq -r .character.voice <<<"$def")
  cp agent-out/mock.html agent-out/mock.nova.html
  rm -f agent-out/document.md agent-out/summary.md agent-out/choices.json agent-out/skip.md agent-out/decisions.json agent-out/page.html
  say "$title is going over the draft"
  hq_status "$title is going over the draft."
  model=$(node "$HQ_MJS" model "$who" --gemini 2>/dev/null || true)
  env_model="AGENT_MODEL_$(tr '[:lower:]' '[:upper:]' <<<"$who")"
  model="${model:-${!env_model:-$(jq -r .model <<<"$def")}}"
  prompt=$(printf 'You are %s. On this mission you work on a draft with Nova, the designer: read .crew/agents/DRAFT.md first, which says what that means and wins over the other two where they differ. Then follow your brief in .crew/agents/%s/%s, and the rules every defined agent works by in .crew/agents/CONTRACT.md.\nMISSION_ID: %s\nAGENT_NAME: %s\nYour document is called "%s".\nThe request is in the environment variable AGENT_TASK; the owner'"'"'s notes on earlier drafts, when there are any, in AGENT_FEEDBACK.\n' \
    "$title" "$who" "$(jq -r .responsibility <<<"$def")" "$MISSION_ID" "$who" "$(jq -r .produces.title <<<"$def")")
  [ -z "$voice" ] || prompt="$prompt"$'\n'"How you write: $voice"
  back() { cp agent-out/mock.nova.html agent-out/mock.html; warn "$1: the owner gets Nova's draft as she drew it"; }
  # run_gemini would die without the CLI, ending Nova's run and naming her: the draft goes on without the agent instead.
  case "$model" in gemini-*) command -v gemini >/dev/null || { back "$title's model is $model, but this sandbox has no gemini CLI"; return 0; } ;; esac
  # Its cost goes to Spend under its own name, and its model and effort are its own.
  AGENT="$who" AGENT_NAME="$who" AGENT_TASK="$NOVA_TASK" AGENT_FEEDBACK="$NOVA_FEEDBACK" CLAUDE_MINUTES=$(jq -r .limits.minutes <<<"$def") \
    run_agent "$doc" "$prompt" "$model" "$(jq -r .limits.turns <<<"$def")" Bash,Read,Write,Edit,Glob,Grep
  if [ -s agent-out/skip.md ] && [ ! -s agent-out/document.md ]; then
    skip=$(head -c 500 agent-out/skip.md | tr '\n' ' ')
    cp agent-out/mock.nova.html agent-out/mock.html
    say "Nothing for $title to add to the draft. $skip"
    DRAFT=$(jq -n --arg a "$who" --arg r "$skip" '{agent:$a,skipped:$r}')
    return 0
  fi
  if [ -s agent-out/blocked.md ]; then back "$title is blocked ($(head -c 200 agent-out/blocked.md | tr '\n' ' '))"; rm -f agent-out/blocked.md; return 0; fi
  [ -s agent-out/document.md ] || { back "$title didn't write agent-out/document.md"; return 0; }
  # A draft that lost half of itself, or its bar of options, was broken rather than reworded.
  was=$(wc -c < agent-out/mock.nova.html | tr -d ' ')
  size=0; [ ! -f agent-out/mock.html ] || size=$(wc -c < agent-out/mock.html | tr -d ' ')
  [ "$size" -ge $((was / 2)) ] || { back "$title left the draft at $size bytes of $was"; return 0; }
  if grep -Eq 'mockbar|data-mock-controls' agent-out/mock.nova.html && ! grep -Eq 'mockbar|data-mock-controls' agent-out/mock.html; then back "$title's draft lost Nova's bar of options and states"; return 0; fi
  choices=$(node .crew/scripts/agents/choices.mjs agent-out || true)
  cp agent-out/document.md "agent-out/$doc.md"
  pathname=$(node "$HQ_MJS" upload "$MISSION_ID" "agent-out/$doc.md") || { back "Couldn't send $title's $doc to HQ"; return 0; }
  summary=$(head -c 1200 agent-out/summary.md 2>/dev/null || true)
  DRAFT=$(jq -n --arg a "$who" --arg n "$doc" --arg p "$pathname" --arg s "$summary" --argjson c "${choices:-null}" '{agent:$a,name:$n,pathname:$p,summary:$s,choices:(($c // {}).choices // [])}')
  say "$title's work is in the draft, with $(jq '.choices | length' <<<"$DRAFT") choices for the owner"
}
DRAFT_AGENT=$(param draft_agent)
if [ -n "$DRAFT_AGENT" ]; then
  if [ -f .crew/scripts/agents/choices.mjs ] && [ -f .crew/agents/DRAFT.md ]; then draft_with "$DRAFT_AGENT"; else warn "This crew can't have $DRAFT_AGENT work on a draft"; fi
fi

pathname=$(node "$HQ_MJS" upload "$MISSION_ID" agent-out/mock.html)
notes=$(head -c 2000 agent-out/notes.md 2>/dev/null || true)
# `draft`: the agent that worked on the mock with her, its document and its choices. Left out when there was none.
hq_report "$(jq -n --arg p "$pathname" --arg n "$notes" --argjson d "$DRAFT" '{agent:"nova",type:"mock",pathname:$p,notes:$n} + (if $d then {draft:$d} else {} end)')"
say "Done."
