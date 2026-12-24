# shellcheck shell=bash
# Shared by `scripts/run/<agent>.sh`: one agent's whole run as a script, for a runner that is not GitHub
# Actions (Agent HQ's Vercel sandboxes). Each script sets AGENT, then sources this. HQ starts the sandbox
# with the repo cloned (see docs/reference.md, "The same run off GitHub Actions"), the crew laid into
# `.crew/`, and these in the environment:
#
#   PARAMS                         JSON from HQ: the same object the workflow gets in `params`
#   GITHUB_REPOSITORY, GH_TOKEN    the repo and an App token for it, scoped to what this agent needs
#                                  (read; post reviews and comments; push, for Bolt, Patch and Rocket)
#   AGENT_ACCESS=web               a defined agent on the web (agents/WEB.md): the sandbox has no checkout
#                                  and no GH_TOKEN, and the tokens above are stand-ins (HQ's sandbox firewall
#                                  holds the real ones). Only custom.sh runs this way.
#   AGENT_HQ_URL                   HQ, plus ACTIONS_ID_TOKEN_REQUEST_URL/TOKEN pointed at HQ's id-token
#                                  stand-in with the job token, so hq.mjs and usage.mjs work unchanged
#   RUN_URL                        where a person reads this run's log (the mission in HQ)
#   CLAUDE_CODE_OAUTH_TOKEN        or ANTHROPIC_API_KEY; HAS_SUBSCRIPTION_TOKEN for the Spend view
#   GEMINI_API_KEY                 the key the gemini CLI reads, for an agent on a gemini-* model (run_gemini);
#                                  never read on the web: run_agent refuses a gemini-* model there
#   AGENT_MODEL_<AGENT>            optional default model (HQ's choice wins, as in the workflow)
#   AGENT_EFFORT_<AGENT>           optional effort level (low, medium, high, xhigh, max); else Claude's own
#   AGENT_HQ_BOT                   optional: the HQ App's slug (default vcn-agent-hq), as the repo variable;
#                                  Iris trusts that App's `<!-- pr-amendment -->` comments (briefs/IRIS.md)
#   AGENT_HQ_BOT_EMAIL             optional: the App's commit identity, as the repo variable
#   HQ_KEPT_LAY                    optional: a command that lays the setup files HQ keeps for the repo
#                                  (crew.json, the risk map, the notes) into the checkout where it has
#                                  none, out of git's sight; `crew_render` runs it before it reads them
#   DRY_RUN=1                      stop before Claude and before anything is pushed or posted
#
# Differences from the workflows: HQ asked for the run, so an event-driven skip only applies when PARAMS
# names the event (Iris on `pull_request`); the agent runs as `claude -p`, or as `gemini -p` with a policy
# file for the tools when its model is a gemini-* one (run_agent picks by the model's name); Scout and
# defined agents on the web refuse a gemini-* model; a push uses
# GH_TOKEN itself (it is the HQ App's token, so workflows run on the push, as with the token HQ mints for
# Actions runs).
set -euo pipefail

: "${AGENT:?AGENT must be set before sourcing common.sh}"
# Scout's app and emulators, when this run starts them (Scout's own run, or an agent trying a flow with
# .crew/scripts/scout/start-env.sh), are this run's: once the run has ended, whatever is left of them is
# the next run's to stop (scripts/scout/env-lock.sh).
export SCOUT_RUN_PID=$$
NAME="$(tr '[:lower:]' '[:upper:]' <<<"${AGENT:0:1}")${AGENT:1}"
say() { echo "[$NAME] $*"; }
warn() { echo "::warning::[$NAME] $*"; }
die() { echo "::error::[$NAME] $*"; exit 1; }

PARAMS="${PARAMS:-{\}}"
# One field of the request; empty when missing or null.
param() { jq -r --arg k "$1" '.[$k] // empty' <<<"$PARAMS"; }

: "${GITHUB_REPOSITORY:?GITHUB_REPOSITORY is required}"
# A defined agent on the web has no GitHub token, on purpose (custom.sh checks that it has none).
[ "${AGENT_ACCESS:-}" = web ] && [ -n "${DEFINED_AGENT:-}" ] || : "${GH_TOKEN:?GH_TOKEN is required}"
export GITHUB_TOKEN="${GITHUB_TOKEN:-${GH_TOKEN:-}}"
export GITHUB_SERVER_URL="${GITHUB_SERVER_URL:-https://github.com}"
RUN_URL="${RUN_URL:-the sandbox log on the mission in HQ}"
export RUN_URL
HQ_MJS=".crew/scripts/agents/hq.mjs"
MISSION_ID="$(param mission_id)"
export MISSION_ID
HEARTBEAT=""
REPORTED=""
CLAUDE_EXIT=0
# The HQ App's slug, for Claude's commands to read (Iris's check of who wrote an amendment comment).
export AGENT_HQ_BOT="${AGENT_HQ_BOT:-vcn-agent-hq}"
# The identity the crew commits with: the HQ App's bot user, so runs on those pushes count as the App's.
GIT_AS=(-c "user.name=$NAME (Agent HQ)" -c "user.email=${AGENT_HQ_BOT_EMAIL:-351332603+vcn-agent-hq[bot]@users.noreply.github.com}")

# ---- HQ
hq_status() { [ -n "$MISSION_ID" ] && node "$HQ_MJS" status "$MISSION_ID" "$AGENT" "${1:-}" || true; }
# The run's final word to HQ. Marks the run as reported, so the exit trap sends no second "failed".
hq_report() { [ -n "$MISSION_ID" ] || { say "No mission: not reporting ${1:0:80}"; return 0; }; node "$HQ_MJS" report "$MISSION_ID" "$1"; REPORTED=1; }
# An empty status is a heartbeat: it keeps HQ from flagging a long run as stalled.
# Detached from the run's output (a sleeping child would hold the sandbox command open for up to ten
# minutes after the script ended), and stopped with its children on exit.
heartbeat_start() {
  [ -n "$MISSION_ID" ] || return 0
  hq_status "${1:-}"
  ( while sleep 600; do node "$HQ_MJS" status "$MISSION_ID" "$AGENT" "" || true; done ) >/dev/null 2>&1 < /dev/null &
  HEARTBEAT=$!
}
heartbeat_stop() {
  [ -n "$HEARTBEAT" ] || return 0
  pkill -P "$HEARTBEAT" 2>/dev/null || true
  kill "$HEARTBEAT" 2>/dev/null || true
  HEARTBEAT=""
}
# Whatever fails, HQ hears about it (as the workflows' "Tell HQ it failed" step), and the heartbeat stops.
# A script sets FAIL_REASON before dying when it has something better than the generic line.
FAIL_REASON=""
finish() {
  local code=$?
  heartbeat_stop
  # An agent that started Scout's app and emulators to try a flow rarely stops them, and on a person's
  # computer they stayed up on Scout's ports after the run, in the way of the next mission's Scout.
  local scout_out="${SCOUT_OUT:-scout-out}"
  if [ -f "$scout_out/emulators.pid" ] || [ -f "$scout_out/next-dev.pid" ] || [ -f "$scout_out/fakes.pid" ]; then
    bash .crew/scripts/scout/stop-env.sh >/dev/null 2>&1 || true
  fi
  if [ "$code" -ne 0 ] && [ -n "$MISSION_ID" ] && [ -z "$REPORTED" ]; then
    local reason="${FAIL_REASON:-The $NAME run failed in the sandbox. See $RUN_URL}"
    node "$HQ_MJS" report "$MISSION_ID" "$(jq -n --arg a "$AGENT" --arg e "${reason:0:400}" '{agent:$a,type:"failed",error:$e}')" || true
  fi
  exit "$code"
}
trap finish EXIT

# ---- The crew and the repo
# Renders the briefs for this repo (the setup action's second step). A branch that predates the crew's
# config (a PR opened before crew.json existed) borrows `.github/agents` from the default branch, the way
# Scout lays main's pieces over a PR, instead of failing.
crew_render() {
  [ -f .crew/scripts/setup/render.mjs ] || die ".crew/ is missing; the runner lays the crew in before starting this"
  # A repo whose setup files Agent HQ keeps (crew.json, the risk map, the notes) has none of them in git:
  # the sandbox laid them into the checkout, out of git's sight, before this script started. A branch
  # opened before they left the repo still tracks them, so checking it out and merging the default branch
  # into it (Patch, on a branch that is behind) takes them out of the tree again. HQ leaves the command
  # that lays them in; run it here, where every agent's checkouts and merges are done and nothing has read
  # the config yet. It writes only what the checkout lacks.
  if [ -n "${HQ_KEPT_LAY:-}" ] && [ -x "$HQ_KEPT_LAY" ]; then "$HQ_KEPT_LAY" || warn "Couldn't lay in the setup files Agent HQ keeps for this repo"; fi
  if [ ! -f .github/agents/crew.json ]; then
    local base
    base=$(gh api "repos/$GITHUB_REPOSITORY" --jq .default_branch)
    git fetch -q origin "+refs/heads/$base:refs/remotes/origin/$base"
    if git cat-file -e "origin/$base:.github/agents/crew.json" 2>/dev/null; then
      say "This branch has no .github/agents/crew.json; using $base's"
      git archive "origin/$base" .github/agents | tar -x
    fi
  fi
  # A config problem is deterministic and says what to fix: its [CrewSetup] line becomes the failure HQ
  # shows on the mission, instead of the generic one. The stderr still reaches the log.
  local errs code=0
  errs=$(mktemp)
  node .crew/scripts/setup/render.mjs 2>"$errs" || code=$?
  cat "$errs" >&2
  if [ "$code" -ne 0 ]; then
    FAIL_REASON=$(grep -m1 '^\[CrewSetup\]' "$errs" || true)
    rm -f "$errs"
    exit "$code"
  fi
  rm -f "$errs"
  use_node
}
# The repo's Node, as setup-node gives a workflow: `.nvmrc`, else crew.json "node". Nothing here names a
# version, a platform or an image: the version is the repo's, the build is the one nodejs.org publishes
# for this machine (`uname`), and a runner that already has that major is left alone. A sandbox image
# carries one Node, and a newer one's npm can refuse a lockfile the repo's own Node accepts ("npm ci can
# only install packages when your package.json and package-lock.json are in sync").
#   - "22" or "22.11": the latest release of that major. "22.11.0": exactly that release.
#   - "lts/*", "latest", or nothing stated: the runner's Node stands.
#   - NODE_DIST_URL (or nvm's NVM_NODEJS_ORG_MIRROR) names another place to fetch from.
# The download is checked against its published SHA-256 and kept under ~/.cache/hq-node. When it can't
# be fetched, or doesn't run here (no build for this platform, another libc), the run goes on with the
# runner's Node and says so.
use_node() {
  local spec want have os arch mirror base dir sum file
  spec=$( { cat .nvmrc 2>/dev/null || jq -r '.node // empty' .github/agents/crew.json 2>/dev/null; } | head -1 | tr -d 'v[:space:]')
  want="${spec%%.*}"
  [[ "$want" =~ ^[0-9]+$ ]] || return 0
  have=$(node -p 'process.versions.node.split(".")[0]')
  [ "$have" != "$want" ] || return 0
  os=$(uname -s | tr '[:upper:]' '[:lower:]')
  case "$(uname -m)" in x86_64|amd64) arch=x64 ;; aarch64|arm64) arch=arm64 ;; *) arch=$(uname -m) ;; esac
  mirror="${NODE_DIST_URL:-${NVM_NODEJS_ORG_MIRROR:-https://nodejs.org/dist}}"
  mirror="${mirror%/}"
  if [[ "$spec" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then base="$mirror/v$spec"; dir="$HOME/.cache/hq-node/$spec"; else base="$mirror/latest-v${want}.x"; dir="$HOME/.cache/hq-node/$want"; fi
  if [ ! -x "$dir/bin/node" ]; then
    local keep="going on with Node $have, which the runner has"
    command -v curl >/dev/null 2>&1 || { warn "This repo asks for Node $spec; there is no curl to fetch it with, $keep"; return 0; }
    read -r sum file < <(curl -fsSL "$base/SHASUMS256.txt" 2>/dev/null | grep -E " node-v[0-9.]+-${os}-${arch}\.tar\.gz\$") || true
    if [ -z "${file:-}" ] || ! curl -fsSL "$base/$file" -o "/tmp/$file"; then
      warn "This repo asks for Node $spec; $base has no build for ${os}-${arch} (or can't be reached), $keep"
      return 0
    fi
    if [ "$( (sha256sum "/tmp/$file" 2>/dev/null || shasum -a 256 "/tmp/$file") | cut -d' ' -f1)" != "$sum" ]; then
      rm -f "/tmp/$file"
      die "The Node $spec download from $base doesn't match its published checksum"
    fi
    rm -rf "$dir" && mkdir -p "$dir" && tar -xzf "/tmp/$file" -C "$dir" --strip-components=1 && rm -f "/tmp/$file"
    if ! "$dir/bin/node" --version >/dev/null 2>&1; then
      rm -rf "$dir"
      warn "This repo asks for Node $spec; the build for ${os}-${arch} doesn't run on this runner, $keep"
      return 0
    fi
  fi
  export PATH="$dir/bin:$PATH"
  hash -r
  say "Using Node $(node --version) (npm $(npm --version)), as the repo asks; the runner has $have"
}
crew_cmd() { jq -r --arg k "$1" '.commands[$k] // empty' .github/agents/crew.json; }
# npm 12 skips every dependency's install scripts that the repo's package.json doesn't list in `allowScripts`
# ("npm warn install-scripts ... blocked"), so a native build or a downloaded binary is missing. The npm the
# repo's own CI and Vercel ran installed with them. The run already runs the repo's code and its locked
# dependencies. So, on npm 12 or later, a repo that hasn't chosen an `allowScripts` list installs as before,
# here and in the run's later npm and npx calls (`npx firebase-tools`, a fallback Playwright). A repo that
# has its own list keeps it.
allow_install_scripts() {
  local major
  major=$(npm --version 2>/dev/null | cut -d. -f1)
  [[ "$major" =~ ^[0-9]+$ ]] && [ "$major" -ge 12 ] || return 0
  [ "$(jq -r 'has("allowScripts")' package.json 2>/dev/null)" != true ] || return 0
  export npm_config_dangerously_allow_all_scripts=true
  say "npm $(npm --version) blocks dependencies' install scripts unless approved; this repo lists none, so they run as with the npm before"
}
install_deps() { allow_install_scripts; say "Installing dependencies"; bash -c "$(crew_cmd install)"; }
scout_port() { jq -r '.scout.port' .github/agents/crew.json; }
# A full history: merges, `git log` and land.mjs need it; a clone HQ made may be shallow.
unshallow() { if [ "$(git rev-parse --is-shallow-repository)" = true ]; then git fetch -q --unshallow || git fetch -q; fi; }
# A branch's tip from the remote, checked out as a local branch of that name (the clone HQ made may hold
# only one revision, detached, with no remote-tracking refs).
checkout_branch() {
  local b="$1"
  git fetch -q origin "+refs/heads/$b:refs/remotes/origin/$b" || die "Couldn't fetch $b"
  git checkout -q -B "$b" "origin/$b" || die "Couldn't check out $b"
}
# The PR, as `gh api` returns it, into pr.json; refuses forks (no secrets go near fork code).
load_pr() {
  local n="$1"
  [[ "$n" =~ ^[0-9]+$ ]] || die "Bad pr_number '$n'"
  gh api "repos/$GITHUB_REPOSITORY/pulls/$n" > pr.json
  [ "$(jq -r .head.repo.full_name pr.json)" = "$GITHUB_REPOSITORY" ] || die "$NAME only works on branches in this repository, not forks"
}

# ---- What earlier agents left on the mission
# HQ sends `artifacts`: the documents the crew's defined agents (agents/README.md) produced earlier on this
# mission, as a JSON list of { name, title, by, url, note }. Each lands in agent-in/<name>.md (with `note`,
# the owner's answer to what the document asked, added under its own heading) with an index in
# agent-in/README.md, and `upstream_note` adds the line to the prompt that sends the agent to read them.
# A document that can't be fetched fails the run: an agent that silently works without the plan it was
# meant to follow is worse than a retry. agent-in/ is never committed.
upstream_fetch() {
  local list name title by url note
  list=$(param artifacts)
  [ -n "$list" ] && [ "$(jq 'length' <<<"$list" 2>/dev/null || echo 0)" -gt 0 ] || return 0
  mkdir -p agent-in .git/info
  grep -qxF agent-in/ .git/info/exclude 2>/dev/null || echo agent-in/ >> .git/info/exclude
  : > agent-in/README.md
  while IFS=$'\t' read -r name title by url; do
    [[ "$name" =~ ^[a-z][a-z0-9-]{1,29}$ ]] || { warn "Leaving out a document with the name '$name'"; continue; }
    curl -fsSL --max-time 60 "$url" -o "agent-in/$name.md" || die "Couldn't fetch $by's $title from HQ"
    # The owner's answer to the questions the document left open settles them for every agent after it.
    note=$(jq -r --arg n "$name" '.[] | select(.name == $n) | .note // empty' <<<"$list")
    [ -z "$note" ] || printf '\n\n## The owner'"'"'s answer\n\nThe owner read this document and answered what it left open. Their answer settles it:\n\n%s\n' "$note" >> "agent-in/$name.md"
    printf -- '- `agent-in/%s.md`: %s, by %s\n' "$name" "$title" "$by" >> agent-in/README.md
    say "Given $by's $title (agent-in/$name.md)"
  # Tab is whitespace to `read`, so an empty field would shift the ones after it: none may be empty.
  done < <(jq -r '.[] | [(.name // ""), ((.title // "") | select(. != "") // "document"), ((.by // "") | select(. != "") // "an earlier agent"), (.url // "")] | @tsv' <<<"$list")
}
# The prompt's line about them; empty when there are none.
upstream_note() {
  [ -s agent-in/README.md ] || return 0
  printf 'Earlier agents on this mission left documents for you, listed in agent-in/README.md. Read them before you start: your brief says how they bind you ("Documents from earlier agents").\n'
}

# ---- Claude
# The model you picked for this agent in HQ, else AGENT_MODEL_<AGENT>, else the crew's default for it in
# scripts/run/models.default.json (the one place the crew's defaults live); `hq.mjs model --default` walks
# that order, as the workflows can too, and fails for an agent missing from the table.
#   pick_model [--gemini]
# A run of one task of Radar or Scout sets MODEL_KEY to agent:task (radar:study, scout:pr) first: HQ answers it
# with the task's own choice in Setup › Models, else the task's default, else the agent's; the fallbacks after HQ
# are the agent's.
# --gemini keeps HQ's gemini-* choice: the run starts its CLI with run_agent. Scout calls it without the flag
# because it can only start Claude (Playwright MCP), so a Gemini choice from HQ falls back there; a Gemini from
# AGENT_MODEL_SCOUT or a table reaches run_agent, which refuses it. Bolt, Patch and Rocket call it without the
# flag too until Gemini has been tried on Radar and Iris (docs/gemini-trial.md).
pick_model() {
  local chosen
  chosen=$(node "$HQ_MJS" model "${MODEL_KEY:-$AGENT}" --default "$@") || die "No default model for $AGENT (see the error above)" >&2
  echo "$chosen"
}
# The effort level picked in HQ for this run (its MODEL_KEY, else the agent), else AGENT_EFFORT_<AGENT>, else
# empty: Claude uses its own default.
pick_effort() {
  local var="AGENT_EFFORT_$(tr '[:lower:]' '[:upper:]' <<<"$AGENT")" chosen
  chosen=$(node "$HQ_MJS" effort "${MODEL_KEY:-$AGENT}" 2>/dev/null) || chosen=""
  if [ -n "$chosen" ]; then echo "$chosen"; return 0; fi
  case "${!var:-}" in
    "") ;;
    low|medium|high|xhigh|max) echo "${!var}" ;;
    *) warn "Ignoring $var='${!var}': not one of low, medium, high, xhigh, max" >&2 ;;
  esac
}
# Runs Claude as claude-code-action would: `claude -p` with the brief, the model, a turn cap, the effort
# level when one is set, and the allowed tools; keeps its stream as the execution file usage.mjs reads, and
# reports the cost to HQ, with the effort (exported as AGENT_RUN_EFFORT, as Claude's init doesn't say it).
#   run_claude <task-for-spend> <prompt> <model> <max-turns> <allowed-tools> [more claude args...]
# Never fails the script; CLAUDE_EXIT holds the exit code for the caller to judge.
run_claude() {
  local task="$1" prompt="$2" model="$3" turns="$4" tools="$5"
  shift 5
  local effort
  effort=$(pick_effort)
  export AGENT_RUN_EFFORT="$effort"
  mkdir -p agent-out
  say "Claude: $model${effort:+, effort $effort}, up to $turns turns${CLAUDE_MINUTES:+ and $CLAUDE_MINUTES minutes}"
  set +e
  ${CLAUDE_MINUTES:+timeout -k 30s ${CLAUDE_MINUTES}m} claude -p "$prompt" --model "$model" ${effort:+--effort "$effort"} --max-turns "$turns" --allowedTools "$tools" --output-format stream-json --verbose "$@" > agent-out/claude.ndjson
  CLAUDE_EXIT=$?
  set -e
  # claude-code-action's execution file is a JSON array of the same messages; usage.mjs reads that shape.
  jq -s '.' agent-out/claude.ndjson > agent-out/execution.json 2>/dev/null || echo '[]' > agent-out/execution.json
  node .crew/scripts/agents/usage.mjs agent-out/execution.json "$AGENT" "$task" "$MISSION_ID" "${PR_NUMBER:-}" || true
  if [ -n "${CLAUDE_MINUTES:-}" ] && [ "$CLAUDE_EXIT" -eq 124 ]; then warn "Claude was stopped after $CLAUDE_MINUTES minutes"
  elif [ "$CLAUDE_EXIT" -ne 0 ]; then warn "Claude exited $CLAUDE_EXIT"; fi
  return 0
}
# Prints why <name> can't run on Gemini here (no gemini CLI, then no GEMINI_API_KEY), or nothing when it can.
# Always returns 0, so it is safe under set -e.
#   gemini_unready <name> <model>
gemini_unready() {
  local name="$1" model="$2"
  if ! command -v gemini >/dev/null; then
    echo "$name's model is $model, but this sandbox has no gemini CLI. Choose a Claude model for $name in the Models card in HQ's Spend view, or add the gemini CLI to the sandbox."
  elif [ -z "${GEMINI_API_KEY:-}" ]; then
    echo "$name's model is $model, but this sandbox has no GEMINI_API_KEY. Choose a Claude model for $name in the Models card in HQ's Spend view, or add GEMINI_API_KEY to the sandbox."
  fi
  return 0
}
# Runs Gemini the way run_claude runs Claude, with the same arguments, files, CLAUDE_EXIT and timeout. What
# limits it is written to a temp dir outside the checkout, so the agent can't edit it mid-run: the policy
# (gemini-policy.mjs: the same tools allowed, every other denied; Gemini loads a --policy file only when its
# name ends in .toml) and, in a home of the run's own (GEMINI_CLI_HOME), a user settings file with the turn
# cap and ignoreLocalEnv (Gemini has no flags for them, and skips a system settings file root doesn't own).
# Headless, Gemini stops in a folder it isn't told to trust, and a trusted one gets to load its own .gemini/
# (settings that override the cap, MCP servers, hooks, extensions) and .env: a checkout with a .gemini/
# doesn't run on Gemini, and ignoreLocalEnv keeps the checkout's .env out (it could point the key at another
# address). Gemini takes no effort level. stdin is closed: headless Gemini would add whatever it reads there to the prompt.
#   run_gemini <task-for-spend> <prompt> <model> <max-turns> <claude-tools> [more gemini args...]
# Never fails the script on Gemini's exit; dies when the gemini CLI or GEMINI_API_KEY is missing, when the
# checkout has its own .gemini/, or when the policy or the turn cap can't be written.
run_gemini() {
  local task="$1" prompt="$2" model="$3" turns="$4" tools="$5"
  shift 5
  local conf err
  FAIL_REASON=$(gemini_unready "$NAME" "$model")
  [ -z "$FAIL_REASON" ] || die "$FAIL_REASON"
  if [ -e .gemini ] || [ -L .gemini ]; then
    FAIL_REASON="$NAME can't run on Gemini in this checkout: it has its own .gemini/, which Gemini CLI would load in a trusted folder (settings over the crew's limits, MCP servers, hooks). Choose a Claude model for $NAME in HQ, or remove .gemini/ from the branch."
    die "$FAIL_REASON"
  fi
  conf=$(mktemp -d)
  # A script that exits 0 without writing (run through a symlink, its main never runs) fails closed too.
  if ! err=$(node .crew/scripts/agents/gemini-policy.mjs "$tools" "$conf/policy.toml" 2>&1) || [ ! -s "$conf/policy.toml" ]; then
    rm -rf "$conf"
    FAIL_REASON="$NAME can't run on Gemini: ${err:-no policy was written}"
    die "$FAIL_REASON"
  fi
  mkdir -p "$conf/.gemini"
  if ! jq -n --argjson t "$turns" '{model:{maxSessionTurns:$t},advanced:{ignoreLocalEnv:true}}' > "$conf/.gemini/settings.json" 2>/dev/null; then
    rm -rf "$conf"
    die "Bad turn limit '$turns'"
  fi
  export AGENT_RUN_EFFORT=""
  mkdir -p agent-out
  say "Gemini: $model, up to $turns turns${CLAUDE_MINUTES:+ and $CLAUDE_MINUTES minutes}"
  set +e
  GEMINI_CLI_HOME="$conf" GEMINI_CLI_TRUST_WORKSPACE=true ${CLAUDE_MINUTES:+timeout -k 30s ${CLAUDE_MINUTES}m} gemini -p "$prompt" --model "$model" --policy "$conf/policy.toml" --output-format stream-json "$@" < /dev/null > agent-out/claude.ndjson
  CLAUDE_EXIT=$?
  set -e
  rm -rf "$conf"
  jq -s '.' agent-out/claude.ndjson > agent-out/execution.json 2>/dev/null || echo '[]' > agent-out/execution.json
  node .crew/scripts/agents/usage.mjs agent-out/execution.json "$AGENT" "$task" "$MISSION_ID" "${PR_NUMBER:-}" || true
  if [ -n "${CLAUDE_MINUTES:-}" ] && [ "$CLAUDE_EXIT" -eq 124 ]; then warn "Gemini was stopped after $CLAUDE_MINUTES minutes"
  elif [ "$CLAUDE_EXIT" -ne 0 ]; then warn "Gemini exited $CLAUDE_EXIT"; fi
  return 0
}
# Runs the agent on the CLI its model needs: run_gemini for a gemini-* model, run_claude for any other. The
# run scripts call this, not run_claude. It refuses a gemini-* model for Scout (its run needs the Playwright
# MCP server, given by a Claude flag) and for a defined agent on the web (its tools are taken away by Claude
# flags). More arguments are Claude flags and reach Claude only: for Gemini they are left out, and the policy
# file limits the tools.
#   run_agent <task-for-spend> <prompt> <model> <max-turns> <allowed-tools> [more claude args...]
# Never fails the script on the CLI's exit; CLAUDE_EXIT holds it, as with run_claude.
run_agent() {
  case "$3" in
    gemini-*)
      if [ "$AGENT" = scout ]; then
        FAIL_REASON="$NAME's model is $3, but Scout can't run on Gemini: Scout drives the browser through the Playwright MCP server, which this run can only give Claude. Choose a Claude model for Scout in AGENT_MODEL_SCOUT or in .github/agents/models.default.json."
        die "$FAIL_REASON"
      fi
      if [ "${AGENT_ACCESS:-}" = web ]; then
        FAIL_REASON="$NAME's model is $3, but $NAME can't run on Gemini on the web: a web run takes away Bash, sub-agents and MCP servers with Claude flags, which Gemini doesn't take. Choose a Claude model for $NAME in the Models card in HQ's Spend view."
        die "$FAIL_REASON"
      fi
      local dropped="" a
      for a in "${@:6}"; do
        case "$a" in --*) dropped="${dropped:+$dropped, }$a" ;; esac
      done
      [ -z "$dropped" ] || say "Leaving out $dropped for Gemini: they are Claude flags, and Gemini's policy file already limits the tools"
      run_gemini "$1" "$2" "$3" "$4" "$5"
      ;;
    *) run_claude "$@" ;;
  esac
}
dry_run() { [ "${DRY_RUN:-}" = "1" ]; }

# A step only a person can take (a setting, a secret, an index, a decision), or a cause outside the code:
# the agent wrote it to agent-out/needs-person.json instead of failing. HQ hands it to a person at once,
# with the exact command, and spends no retry, reading or repair on it. Nothing is committed or pushed.
# Ends the run when the file is there and says what to do; otherwise returns and the run goes on.
# An HQ that doesn't take the report yet refuses it: the exit trap then sends the same step as a blocked
# note (FAIL_REASON), which is what the agent would have written before.
needs_person() {
  [ -e agent-out/needs-person.json ] || return 0
  local tool="${HQ_MJS%/*}/needs-person.mjs" report
  report=$(node "$tool" "$AGENT") || { warn "agent-out/needs-person.json has no title or isn't JSON: going on without it"; return 0; }
  FAIL_REASON="$NAME is blocked: $(node "$tool" --blocked | head -c 400)"
  say "Stopped: the next step is a person's. $(jq -r .title <<<"$report")"
  if dry_run; then say "DRY_RUN: would report $report"; fi
  hq_report "$report"
  say "Done."
  exit 0
}

# ---- Git
# Commits what the agent changed as the App's bot user and pushes it to `branch` (plain, never forced,
# unless told to). GH_TOKEN is the App's token, so the repo's workflows run on the push.
push_branch() {
  local branch="$1" force="${2:-}"
  local remote="https://x-access-token:${GH_TOKEN}@github.com/${GITHUB_REPOSITORY}.git"
  if dry_run; then say "DRY_RUN: would push $(git rev-parse --short HEAD) to $branch${force:+ (forced)}"; return 0; fi
  if [ -n "$force" ]; then git push -q -f "$remote" "HEAD:refs/heads/$branch"; else git push -q "$remote" "HEAD:refs/heads/$branch"; fi
  say "Pushed $(git rev-parse --short HEAD) to $branch"
}
