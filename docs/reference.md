# Reference

How the crew works, in full. To install it in a repo, read [SETUP.md](../SETUP.md) instead; the
[README](../README.md) is the short version. Much of this describes the crew working with Agent HQ, the
dashboard that starts missions and collects results; without one (no `AGENT_HQ_URL` variable), Iris, Scout,
Radar's labels and the production probe run from the repo's own events and report on the PR and the run.

The crew Agent HQ runs in every repo it works on: **Nova** designs
the mock, **Bolt** builds, **Iris** reviews, **Patch** fixes, **Scout** tests in a browser, **Radar** labels
impact, triages, audits and studies the questions you ask it (a report plus findings HQ turns into Ideas or
missions), **Rocket** lands the finished PRs into a release and ships it. This repo holds
the crew once. A repo that uses the crew keeps only its own answers (what the product is, how to lint and
test it, what Scout can log in as) and seven thin workflows that call the ones here. Change the crew here,
tag a release, and every repo gets it.

```
agent-crew (this repo)                          a repo the crew works in
├── action.yml          "set up the crew"       ├── .github/workflows/agent-nova.yml   ─┐
├── .github/workflows/  reusable workflows      │   agent-bolt.yml, agent-iris.yml,     │ thin callers,
│   agent-nova.yml, agent-bolt.yml,             │   agent-patch.yml, agent-radar.yml,   │ `uses: …@v1`
│   agent-iris.yml, agent-patch.yml,            │   agent-rocket.yml, scout-qa.yml     ─┘
│   agent-radar.yml, agent-rocket.yml,          ├── .github/agents/crew.json           the repo's answers
│   scout-qa.yml                                │   risk-map.json, lessons/,   
├── briefs/  NOVA BOLT IRIS PATCH RADAR ROCKET  │   {NOVA,BOLT,IRIS,PATCH,RADAR,SCOUT,ROCKET}.notes.md (optional)
├── agents/  agents defined as folders (atlas)  │
├── scripts/agents/  hq, usage, impact, …       ├── .github/scout/core-flows.md
├── scripts/scout/   report, evidence, env, …   ├── scripts/scout/seed.mjs, fixtures.mjs
├── scripts/rocket/    land.mjs (the landing loop) ├── e2e/scout/_support/scout.ts  (Playwright harness + logins)
└── playwright.scout.config.ts                  └── e2e/scout/core/*.spec.ts
```

## Scout's modes

`pr` tests one pull request and posts on it. `regression` tests the latest main across every flow in
`.github/scout/core-flows.md` (Radar starts it when enough has merged; HQ's Health card runs it by hand),
or, given a commit and a mission, a release branch Rocket built, reporting to that release in HQ: that
run has no agent and runs the committed core and kept flows as they are, with the release's own copy of
any core spec, seed or crew config one of its PRs changed (the copy main will hold once it merges).
`coverage` writes the committed
specs that core flows still lack (see Three tiers of testing).
`smoke` runs one scenario HQ hands it (a smoke test saved in HQ, on its schedule: about every 24 hours,
after each production deploy, or by hand) on main or on the deployed commit, reusing the spec it wrote
last time; the result goes to the HQ mission that started it, never to a PR. A smoke run with `check`
set is step 1 of a new test in HQ's Tests tab: Scout walks the scenario once and writes its own read of
how the app works today to `scout-out/check.json` (`expected`, `wrong`, or `cant-tell` when it couldn't
reach the point that would show), which goes to HQ with the evidence; a person marks it from there. Bolt
has the same step at the code: in mode `check` (`level` is `unit` or `integration`) it writes the test for
the described behaviour, runs it against the code as it is, and reports its read with the files, committing
nothing (`briefs/BOLT.md`, "Mode check").

In any mode, `only` (flow titles, one per line, from HQ's "Re-run this flow") makes Scout re-run those
flows alone from the specs it kept, work out why each failed last time, and report just those; HQ folds
the results into the previous run so the verdict still covers every flow. Every run also records what
each flow did and checked, step by step (`scout/steps-reporter.cjs` → `scout-out/steps.json`): HQ shows
it beside the screenshots, and a failed flow Scout wrote no repro for gets its steps from there.

## Three tiers of testing

The same Scout, three jobs, each with a different owner of the tests and a different trust level:

| Tier | When | What runs | Who writes it |
| --- | --- | --- | --- |
| Feature | every PR push | the core flows, the **kept flows** of the areas the diff touches, and Scout's own flows for the change | Scout, guided by you |
| Release | Rocket's release branch | the committed core and kept flows only, **no agent**: the same gate every release | you, by keeping flows and merging coverage PRs |
| Production | every 15 minutes | `e2e/scout/probe/*.spec.ts` against the live site, plain Playwright, no agent (`scout-probe.yml`) | you, once |

Tests live in the product repo, so they version with the code:

```
.github/scout/
  core-flows.md        the release contract: the journeys that must not break
  flows/<area>.md      guidance per area (front matter `paths:`; prose for Scout; a table of kept flows)
e2e/scout/
  core/                the committed suite from main; `core/_seed/*.mjs` for data beyond the base seed
  features/<area>/     kept flows, promoted from PR runs in HQ ("Keep this flow"); seeds in `features/_seed/`
  probe/               production probes: read-only, no seeding, never run by Scout
  pr-*                 Scout's scratch for one PR (an artifact, 30 days; the sources also go to HQ)
```

How you steer Scout, from the most general to the most specific:

- **Area guidance** (`.github/scout/flows/<area>.md`): what to always check there, the accounts, the edge
  cases, what not to test. `scripts/scout/areas.mjs` matches a PR's changed files to the areas' `paths`;
  Scout gets their text, their kept flows run, and the other areas' kept flows are left out.
- **Test plan** on the mission in HQ: what Scout makes sure of on every run of that PR (`plan`).
- **Focus** on one run, from "Ask the crew" or `/scout <note>`.
- **Adjust this flow** in HQ's evidence viewer: Scout rewrites one spec the way you say and runs it again
  (`only` + `adjust`). Patch asks for the same when a QA round's red flow is one Scout wrote for the run
  and the flow, not the code, is wrong: it changes nothing and reports `{ agent: "patch", type:
  "flowWrong", only, adjust, summary }` (`only` one flow title per line, as Scout takes it), and HQ
  re-runs Scout on those flows with that adjustment instead of sending Patch again.
  When the red flow is right as it is and only the verdict is out of date (a `test.fail()` flow that a
  Scout without that fix counted as failed), Patch writes `agent-out/rerun.json` (`only`, `why`) and
  sends the same report with `adjust` starting "Run again as it is, changing nothing:": Scout runs the
  flows unchanged, and `pieces.sh` puts back any edit to a core spec, so it works for committed flows too.
- **Keep this flow** in the evidence viewer: HQ commits one of Scout's specs to the PR's branch under
  `e2e/scout/features/<area>/`, with its seed, and adds a row to the area file. No agent involved.
- **Intended changes** on the mission in HQ (`intended_changes`), and **This is intended** on a failed
  flow (`intended`): see the next section.

### Existing flows and intended changes

A change that alters behaviour on purpose makes a committed flow that asserts the old behaviour fail.
That is not a bug, so Scout decides it instead of reporting it (`scout/PROMPT.md`, "Existing flows and
intended changes"):

- **On its own.** On a full PR run, when a core or kept flow the PR doesn't itself edit fails in the
  recorded run, Scout's agent is run once more for just those flows (`scout-out/triage.json`). It reads
  each against the PR's task, the test plan, the mission's Intended changes and the diff, and writes one
  entry per flow to `scout-out/corrections.json`: `intended` (the old check no longer applies and the new
  behaviour is on screen: it rewrites the spec to assert the new behaviour), `regression` (the PR broke
  something it didn't mean to, or the failure has nothing to do with the diff) or `cant-tell` (with
  exactly what it could not decide). Only `intended` changes anything; the other two stay failed. When a
  correction was taken, the flows are recorded again, so the verdict is of the corrected specs.
- **Because a person said so.** HQ's "This is intended" on a failed flow sends `only` (the flow) with
  `intended`: JSON, `[{ flow, by, note, path?, was?, now?, why? }]`. Scout corrects those flows and
  re-runs them. On a release's regression HQ sends the same for a flow a mission aboard already corrected,
  which is the one case a release run has an agent.
- **The run checks every correction** (`scripts/scout/corrections.mjs`, `settle`): the corrected spec is
  compared with the copy the run started from, and one that was deleted, lost its test's title, skips a
  test, adds `.only`, turns a check into `expect.soft`, or has fewer tests or checks than before is put
  back as it was. Its flow then fails as before, and the entry says why it was refused. A committed spec
  the agent changed with no `intended` entry is put back too (`pieces.sh` for core, `settle` for kept
  flows), so a kept flow can no longer pass on a PR with an edit nothing commits and then fail the release.
- **HQ gets them as data.** The evidence manifest carries `corrections`: each entry with `by` (`scout`,
  or who marked it), `refused` when the check refused it, and `passed` (whether its flow passed in the
  recorded run), and the corrected spec and seed sources among `specs`. HQ lists them on the mission,
  commits the ones that passed to the branch and has the PR checked again on that commit. The PR comment
  lists them too. Scout on GitHub Actions (`scout-qa.yml`) doesn't do any of this yet: there a run is as
  before, and HQ reads the missing field as "no corrections".

Mode `coverage` (weekly, from HQ; or "Write missing specs" on the Health card) is a regression run on
main in which Scout writes a committed spec under `e2e/scout/core/` for every core flow that has none and
fills the **Committed spec** column; HQ opens a PR with what it wrote. The release gate only ever grows by
a merge someone reviewed.

### Production probe

`.github/workflows/scout-probe.yml` runs `e2e/scout/probe/*.spec.ts` against the live site (crew.json
`"probe": { "url": "https://..." }`, or the `base_url` input) and reports to HQ (`POST /api/agents/probe`),
which shows each repo as up or down on the board's Live dots and pushes a notice when that changes
(without an HQ, a failed probe is a red run and GitHub's notice of it). No
agent, no emulators: Playwright alone, so a run takes about a minute and every 15 minutes is fine. Specs
that sign in read `PROBE_EMAIL` and `PROBE_PASSWORD` from repo secrets: a dedicated, least-privilege
account. Keep the probes few and read-only; they prove the service is serving, not that features work.

The thin caller is `templates/probe/.github/workflows/scout-probe.yml`.

### Unit and integration results

HQ's Tests tab shows a repo's unit and integration tests only once the repo's own CI reports them (`POST
/api/tests/results`); a repo that doesn't report shows none. `scripts/agents/test-results.mjs` does it:
it reads the JSON report vitest or jest wrote, turns each test into a row (`describe › test`, its file
from the repo root, passed or failed, seconds, the error's first line; skipped and todo tests are left
out, and a file that failed with no failed test, because it failed to load or a
hook threw, is one `error` row), and posts it with the job's OIDC token, in
reports of up to 2000 tests. HQ takes the stage from the token: a `pull_request` run counts at its PR, a
push to `release/*` at the release, a push to the default branch at main. Any other run is skipped. It
never fails CI over HQ: no `AGENT_HQ_URL`, no results file, no token or a refusal is a warning (a 401
means the job lacks `id-token: write`). Add a job like this to the repo's CI, one step per level:

```yaml
on:
  pull_request:
  push:
    branches: [main, 'release/**']   # your default branch, and Rocket's release branches

jobs:
  unit:
    runs-on: ubuntu-latest
    permissions:
      contents: read
      id-token: write                # the OIDC token HQ checks
    steps:
      - uses: actions/checkout@v7
      - uses: vehicle-care-network/agent-crew@v1   # lays the crew into .crew/
        id: crew
      - uses: actions/setup-node@v7
        with:
          node-version: ${{ steps.crew.outputs.node }}
      - run: npm ci
      # vitest; for jest: npx jest --json --outputFile=unit-results.json
      - run: npx vitest run --reporter=default --reporter=json --outputFile=unit-results.json
      - run: node .crew/scripts/agents/test-results.mjs unit unit-results.json
        if: ${{ !cancelled() }}             # report failed runs too
        env:
          AGENT_HQ_URL: ${{ vars.AGENT_HQ_URL }}
```

For integration tests, the same step with `integration` and that run's report.

## Designs: Nova

Every mission that starts with a mock starts with **Nova** (`agent-nova.yml`): HQ sends her the task and
she makes one self-contained HTML mock in the app's own look (brief: `briefs/NOVA.md`), uploaded to HQ for
approval. Notes on it send her a revision (`mock_url` is the version to continue from, `feedback` the
numbered notes); approval sends the mock to Bolt to build. She also redesigns an open PR: given
`pr_number`, she works on that PR's branch and mocks what it does now plus the asked-for improvements;
when that mock is approved, HQ sends Bolt with `branch` set to the PR's branch, and Bolt builds the new
mock on top of the existing code and pushes to the same branch (a plain push, never forced), after which
the PR goes back through Iris and Scout. A design can also stay a design: HQ keeps it without building.
Her model is chosen in HQ like the others, else the repo variable `AGENT_MODEL_NOVA`.

## Defined agents

Beyond the seven agents above, an agent can be a folder under `agents/`: its `agent.json` says who it is,
where in a mission it runs, what it reads and what it hands back, and its `BRIEF.md` says what it is
responsible for. There is no workflow or run script per agent: `scripts/run/custom.sh` runs any of them
from its definition, and HQ reads the same folder to show the agent and place it in missions.
[`agents/README.md`](../agents/README.md) is the format and how to add one.

- **Where they run.** Today, `before-build`: when a mission is about to go to Bolt, HQ first runs each
  defined agent that is on for the repo, in `order`. Radar's triage of the mission comes first: an agent
  it lists under `skip` (and whose definition has `canSkip`) is passed over without a run, on low and
  normal work. An agent that does run may still answer "nothing to do", and the mission goes straight on.
- **What they hand back.** A `document`: `agent-out/document.md` for the agents after it, an optional
  `agent-out/page.html` for people, and a summary. With `agent-out/decisions.json` (its questions for
  the owner, which HQ shows as multiple choice), or a `gate` of
  `always`, the mission waits for the owner before going on.
- **How they are linked.** HQ sends every later run on the mission an `artifacts` list (the documents
  produced so far, as signed links). `upstream_fetch` in `scripts/run/common.sh` lays them into
  `agent-in/`, and Bolt, Iris and Patch read them first. Nothing names the next agent.
- **On for a repo** with `"agents": { "<name>": true }` in its `crew.json`, unless the definition's
  `enabled` already turns it on everywhere. The repo's additions go in `.github/agents/<NAME>.notes.md`.
- **Sandbox runs only**, with a token that can read the repo and nothing else.
- **In the code, or on the web** (`access`). In the code, the default, is the above. An agent on the web
  gets `WebSearch` and `WebFetch` and no shell, in a sandbox HQ makes with no checkout and no GitHub token;
  the Claude credential and HQ's token stay with the sandbox's firewall, and the sandbox holds stand-ins.
  It is given the request alone (as `agent-in/task.md`), hands back Markdown alone, and the mission always
  waits for the owner after it. `custom.sh` refuses the run when the definition and the sandbox disagree
  (`AGENT_ACCESS`), or when a run for the web has the code or a GitHub token.
  [`agents/WEB.md`](../agents/WEB.md) holds its rules.

Two are defined today, both before the build and both on in every repo unless its `crew.json` turns them
off (`"agents": { "atlas": false }`). Atlas, the
architect, plans how a change fits the codebase. Penny, the copywriter, runs after Atlas (`order` 200) and
writes a copy deck: every string the change shows a person, which Bolt uses as written and Iris checks
the PR against.

## Releases: Rocket

A release is a batch of the crew's finished PRs (Iris approved, Scout passed, checks green, no conflicts)
landed together. HQ starts one on its schedule, or when you press Release there, and sends **Rocket**
(`agent-rocket.yml`) the PRs in landing order. Rocket cuts `release/<version>` from the default branch
(`version` is `v2026.11.05`, then `.2`, `.3` for later releases the same day), merges each PR into it with a
merge commit, and runs the repo's `typecheck`, `lint` and `test` after every one (reinstalling first when
the PR changed `package.json` or a lockfile). A check that already fails on the default branch is skipped
for the whole release and named on the release in HQ: it is main's problem, not a PR's. Clean merges need no
agent and cost nothing. A conflict or a failing check brings in Rocket's agent (brief: `briefs/ROCKET.md`),
which resolves it on the release branch keeping both PRs' behaviour; a PR it can't make work is left out
with a reason the person reads on its mission. Rocket pushes the release branch, and the repo's staging
branch too when `crew.json` names one:

```json
  "release": { "stagingBranch": "staging" }
```

HQ then opens the release PR, sends Scout for a regression run on it (`mode: regression` with the branch's
`sha` and the release's `mission_id`), and once that passes merges the release PR into main with a merge
commit (so GitHub marks every landed PR merged), tags it and publishes a GitHub Release. A failed regression
holds the release for you and files the failures as Ideas. Rocket's model is chosen in HQ like the others,
else the repo variable `AGENT_MODEL_ROCKET`. Rocket's commits are "Land #N: <title>" and, after an
integration fix, "Fix the integration of #N for <version>".

## How a run works

1. HQ (or a label, a `/scout` comment, a schedule) starts the repo's thin workflow. HQ always sends one
   input, `params`, a JSON string, so the contract between HQ and the repos never drifts.
2. The thin workflow calls the reusable one here at a pinned tag.
3. The reusable workflow checks the repo out, then runs the **setup action** (`action.yml`): it lays this
   repo's scripts, briefs and Playwright config into `.crew/` in the checkout (kept out of git through
   `.git/info/exclude`), and renders the briefs with the repo's `.github/agents/crew.json` and notes.
4. The agent runs with `.crew/briefs/<AGENT>.md`, reports to HQ with `.crew/scripts/agents/hq.mjs`
   (GitHub OIDC, no HQ secret anywhere), and Bolt and Patch push as the HQ App with a token HQ mints.

### The same run off GitHub Actions

Every agent can also run in a sandbox HQ starts itself (a Vercel Sandbox: an Ubuntu microVM with Node,
git, `gh`, `jq`, `sudo` and Claude Code). `scripts/run/<agent>.sh` is that agent's whole run as one
script: the workflow's steps in order, with `claude -p` in place of claude-code-action; `common.sh` holds
what they share (HQ reports and the heartbeat, the Claude run with its usage sent to HQ, the App-identity
commit and push). HQ clones the repo on the branch the agent works on (the PR's for Iris, Patch and Nova,
Bolt's `branch`, else the default branch), lays this repo into `.crew/` the way the setup action does, and
runs the script with the request in `PARAMS` (the same JSON as the workflow input), `GITHUB_REPOSITORY`
and a `GH_TOKEN` for the repo scoped to what that agent's workflow had (read; review, label and comment;
push for Bolt, Patch and Rocket, who push with it as the HQ App, so the repo's workflows run on the push),
the Claude credential (and `GEMINI_API_KEY` for an agent on a `gemini-*` model), HQ's address and
`RUN_URL` (the mission in HQ). Instead of GitHub's OIDC endpoint, HQ points `ACTIONS_ID_TOKEN_REQUEST_URL`
at its own `/api/runner/id-token` with a job token, so `hq.mjs` and `usage.mjs` run unchanged. `DRY_RUN=1`
stops before Claude and before anything is pushed or posted.
`common.sh` starts Gemini (`run_gemini`, `gemini -p`) in place of Claude when the agent's model is a
`gemini-*` one (see [Models](#models)): the same tools as
the Claude run, as a policy file that denies every other tool, and the turn cap as a settings file, both
written outside the checkout before Gemini starts and removed after it.

A repo's settings can live in HQ instead of the repo (`crew.json`, `risk-map.json` and the notes beside
them): the sandbox lays them into the checkout where it has none and lists them in `.git/info/exclude`, so
no agent commits them. It leaves the command that does it in `HQ_KEPT_LAY`, and `crew_render` runs that
again before it reads the config, because a checkout of a branch that still tracks those files followed by
a merge of the default branch takes them out of the tree. A file the checkout has is never replaced.

What differs from Actions, agent by agent:

- **Scout** needs Java (the emulators) and Playwright's Chromium: HQ keeps a prepared image (a snapshot
  with both installed, plus the emulator jars and the Playwright MCP server; rebuilt weekly) and, without
  one, the script installs them itself (about a minute and a half). The specs Scout wrote on a PR's earlier
  run come back from HQ (`hq.mjs specs-pull`, the sources HQ kept with the run's evidence) instead of an
  artifact, and so does a saved smoke test's spec (the one from its last passing run, until its steps are
  edited), so every run of a saved test is the same test; a regression run starts from the committed flows
  every time. The app under test is
  started without the run's credentials in its environment.
- **Iris** takes the repo's `pull_request` event when HQ passes it on (`params.event`, `params.action`),
  with the workflow's skips (drafts, `agent/*` branches, crew-only PRs, nothing new since her review).
- **Radar** has a `label` mode (the impact label, no AI) for HQ to run on PR events, and HQ's tick keeps
  the audit and regression-check schedules for repos off Actions; the daily "is main due?" decision lives in
  HQ (it reads HQ's own record of the last run, where `regression-due.mjs` reads GitHub's run list).
- **Patch** amends a PR's description when Iris's point is about it: no agent may edit a description, so
  Patch writes the text to `agent-out/pr-amendment.md` and `patch.sh` posts it on the PR as a comment
  starting `<!-- pr-amendment -->`. Iris reads those comments (from the HQ App or a repo member) as part of the
  description, so the point clears. A round whose only fix is the amendment pushes nothing and reports
  `fixed`. On Actions, Patch's token can't comment, so this needs the sandbox. The HQ App is
  `vcn-agent-hq[bot]` unless the sandbox has `AGENT_HQ_BOT` in its environment: with another App, HQ must
  pass the repo's `AGENT_HQ_BOT` to Iris's sandbox, or she ignores Patch's amendment.
- Concurrency: HQ replaces a running Scout or Iris on the same PR with the new run and refuses a second
  Rocket per repo, as the workflows' groups did.

HQ's Setup view (Runners) decides where runs go: a repo moved as a whole runs every agent in sandboxes
and only there (HQ then starts what the repo's thin callers used to, so they can be deleted), and for the
other repos each agent has a share of runs that try a sandbox and fall back to Actions.

## The crew on your machine

`templates/local/` is a Claude Code skill, installed as `.claude/skills/crew/`: `SKILL.md` and one helper,
`crew.mjs`. `/crew <what to build>` runs Nova, Bolt, Iris and Patch in the person's own checkout, with no
HQ and no workflow.

- **The briefs stay the source.** `crew.mjs prepare` does what the setup action does: it fetches the crew
  at `v1` (or `CREW_REF`, from `CREW_REPO`; `CREW_DIR` uses a local checkout), copies `scripts/`,
  `briefs/` and `scout/` into `.crew/`, adds `.crew/` and `agent-out/` to `.git/info/exclude`, and runs
  `render.mjs`. Offline, it reuses the last copy.
- **Each agent is a subagent** of the Claude Code session, told to follow `.crew/briefs/<AGENT>.md` with
  the local stand-ins for what HQ and the workflow provide: the values of the brief's environment
  variables (the task and the person's notes are files in `agent-out/`; the mock "link" is a file there),
  no `hq.mjs` calls, and, with no pull request yet, `git diff <base>...HEAD` and `agent-out/review.json`
  where the briefs use `gh pr diff` and the PR's reviews. The session does the workflow's part: it
  commits (as the person, never as the HQ App), keeps each mock version, runs the repo's checks, and adds
  Patch's lesson to `.github/agents/lessons/`. `crew.mjs guard` refuses an agent's change under `.github/`, `.crew/`,
  `.claude/` or to an `.env*` file.
- **The person decides** three times: on the mock (approve, or notes for another version), on the built
  branch (changes go to Patch as a `request`), and before the push that opens the pull request. The
  branch is `crew/<name>`, never the default branch, and nothing is merged. A pull request whose last
  review still asks for changes is opened as a draft. Because the branch is not `agent/*`, the repo's own
  Iris reviews the pull request on GitHub as she does any other.
- Not included: Scout and Rocket, Nova's redesign of an open PR, Bolt's `check` mode, and Patch's
  `conflicts` and `qa` reasons. The agents use the model of the Claude Code session.

## What a repo provides

`.github/agents/crew.json`:

```json
{
  "product": "SmogSupport, the admin and shop-management app for smog stations",
  "node": "22",
  "commands": {
    "install": "npm ci",
    "format": "npm run format",
    "lint": "npm run lint",
    "typecheck": "npx tsc --noEmit",
    "test": "npm test"
  },
  "paths": { "source": ["app/", "views/"], "models": "app/models/", "tests": "app/__tests__/" },
  "scout": {
    "port": 3000,
    "readyPath": "/login",
    "warm": ["/admin"],
    "env": { "SOME_API_KEY": "scout-dummy" },
    "firebaseRules": true,
    "blockHosts": ["api.stripe.com"]
  }
}
```

- `node` is used when the repo has no `.nvmrc`. The crew pins no Node of its own: a repo that states neither gets the current LTS on GitHub Actions and its runner's Node elsewhere. On Actions `setup-node` installs the version; off Actions (`use_node` in `scripts/run/common.sh`) a runner whose Node major differs fetches the repo's from nodejs.org for its own platform (`uname`): the latest of a major for `22`, exactly `22.11.0` when the repo says so. `NODE_DIST_URL` names a mirror. A platform with no published build keeps its own Node, with a warning. `commands` are run with `bash -c` from the repo root.
- `paths` only feed the briefs' prose. `scout.env` values may use `${APP_PORT}`.
- `scout.blockHosts` is applied runner-wide (`/etc/hosts`), so it must never name Agent HQ itself (Scout
  reports its verdict there, and a blocked HQ leaves the mission on "Scout is testing" for good) nor
  `api.anthropic.com` (Scout's own agent runs on it; blocked, every run dies with ECONNREFUSED before
  testing, HQ records a QA error). The script skips both with a warning if a repo lists them anyway. To
  keep the app under test from calling Claude, leave `ANTHROPIC_API_KEY` out of `scout.env`: Scout's
  environment never sets it. It is applied only on a runner made for the run (a sandbox, a GitHub Actions
  runner). An Agent HQ installed on a person's own computer runs Scout there, and Scout never edits that
  computer's `/etc/hosts`: the hosts stay reachable, the log says so, and the app still has no key for them.
- **One Scout environment at a time on a computer.** The app and the emulators listen on fixed ports
  (`scout.port`, 8080, 9099) under one emulator project, so two can't be up together. `start-env.sh` takes
  the environment before it starts anything (`scripts/scout/env-lock.sh`: a directory,
  `/tmp/agent-crew-scout-env-<uid>.lock`, naming the checkout, the run and the servers it started) and
  `stop-env.sh` gives it back; every run script stops an environment its agent started and left up. On a
  person's own computer (an Agent HQ installed there; `HQ_TMP` is set) a second run waits for the first,
  up to 20 minutes (`SCOUT_ENV_WAIT`, seconds); anywhere else it ends at once. What a killed run left
  behind (its run has ended, its checkout is gone, or nothing it started still runs) is stopped by the
  next run, the Firestore emulator's own java process included. A port that already answers for any other
  reason is never Scout's to use or to stop: the run ends naming the port, the process that holds it and
  how to free it (stop it, or `SCOUT_APP_PORT`, `SCOUT_FS_PORT`, `SCOUT_AUTH_PORT`). A server of the run's
  own that stops while starting ends the start at once: "is up" only ever meant "the port answers".
- `scout.app: false` (optional): the repo has no app to open in a browser (a library, scripts, the crew
  itself). Scout then runs `commands.test` and reports that as its one flow, passed or failed with the
  first failing line; a coverage or scheduled regression run does nothing. The other `scout` keys stay
  (every repo defines them) and are not used.
- `scout.fakesPort` (optional): the first fake service's port, 4600 when left out.
- `.github/scout/fakes/<name>.json` (optional): the repo's own definition of a fake service, which
  replaces Agent HQ's of the same name on that branch. See [Fake services](#fake-services).
- `.github/agents/<AGENT>.notes.md` (NOVA, BOLT, IRIS, PATCH, RADAR, SCOUT, ROCKET): the repo's own additions to a
  brief, inserted under "This repo". Keep them short and concrete: conventions the linter can't catch,
  what Scout can log in as, what it can't test here.
- `.github/agents/risk-map.json` (Radar's impact tiers), `.github/scout/core-flows.md`, the area guidance
  in `.github/scout/flows/*.md`, the base seed (`scripts/scout/seed.mjs`, `fixtures.mjs`), the Playwright
  harness with the repo's login helpers (`e2e/scout/_support/scout.ts`; it must compile under the repo's
  own `tsc`, which is why it isn't shared), the core specs (`e2e/scout/core/`), the kept flows
  (`e2e/scout/features/`) and the production probes (`e2e/scout/probe/`) stay in the repo: they describe
  the product, not the crew. On a PR, Scout takes the core specs, seed and config from `main` (a PR can't
  weaken what they check) but the harness, and the kept flows, from the PR when it has them: a PR that
  changes the header fixes the sign-in helper in the same PR, a PR that changes a feature updates its
  kept flow in the same PR (Iris reviews that like any code), and a Patch fix to either takes effect.
- `probe.url` in `crew.json`: the live site the production probe checks.
- `release.stagingBranch` (optional): the branch Rocket also force-pushes each release to, so the repo's
  staging site shows what is about to ship.
- Secrets `CLAUDE_CODE_OAUTH_TOKEN` (or `ANTHROPIC_API_KEY`) on the repo or its organization, passed to the
  crew by name (see Access) (a `GEMINI_API_KEY` secret does nothing here: runs on GitHub Actions only start
  Claude), and the label `scout`. With Agent HQ: the variable `AGENT_HQ_URL`, the label `agent`, the HQ
  GitHub App installed, and branch protection on `main`.

- `.claude/skills/crew/`: the `/crew` skill (above). It holds no copy of the briefs.

Starters for all of these are in `templates/`, and `scripts/setup/check.mjs` checks a repo has them.

## Fake services

Scout starts the app with no third-party keys and with those hosts blocked, so a flow that depends on
one (a booking through Nylas, a payment through Stripe) can't run. A fake service is a local stand-in:
one JSON definition of the routes it answers, the environment variables that point the app at it, the
real hosts it replaces and the webhooks it can send. `scripts/scout/fakes.mjs` runs every fake, each on
its own port (4600, 4601… by name); nothing in the crew knows any particular service, so a new one is a
new definition and no code. The format is in [`scout/FAKES.md`](../scout/FAKES.md).

- **Where definitions come from.** Agent HQ's Fakes page keeps them per repo. You name a service there
  and Radar (mode `fake`) reads the code for every call the app makes to it, the variables that point at
  it, and the webhooks and redirects that come back, and drafts the definition; you change anything you
  like afterwards. A repo's `.github/scout/fakes/<name>.json` replaces HQ's definition of that name on
  the branch that has it, and is all a repo without an HQ uses.
- **In a run.** Before the app starts, Scout pulls the repo's fakes (`hq.mjs fakes-pull`), and
  `start-env.sh` lays the repo's files over them, starts the server, appends each fake's variables to
  `.env.local` after `scout.env`, and adds the fakes' real hosts to the blocked list. Every call is
  recorded in `scout-out/fakes/requests.ndjson`, and a call no route answers gets `501`, which Scout
  reports as a gap in the fake.
- **What the app must allow.** The address it calls has to come from the environment. Where it is a
  constant, Radar lists the change under the definition's `needs`, and HQ offers it to Bolt as a mission.

`node --test scripts/scout/fakes.test.mjs` runs the server's tests.

## Diagnosing a failure

Agent HQ's mission manager, Shep, takes every mission that fails and finds the root cause before anything
runs again; a retry happens only when the cause is something no change would fix. Radar's mode `diagnose`
is how it finds out. HQ sends whose run failed (`agent`, or `ci` for a check on the pull request), what
it was for and what failed (`task`), the end of the run's log (`log`), the mission's pull request
(`pr_number`, checked out so Radar reads the code that ran) and the fixes Shep already has under way
(`known`). Radar reads the log against that code, the crew's scripts under `.crew/` and the repo's side
of them, and writes `radar-out/diagnosis.json`:

| Field | What it holds |
| --- | --- |
| `where` | `code` (the mission's own change), `test` (a test, flow or check that is itself wrong), `pr` (the pull request's description, not its code), `repo` (this repository's base branch, not the mission's change), `crew` (the crew's scripts or briefs), `hq` (how HQ started the run, or its image), `wait` (a pull request the mission builds on has to land first), `moot` (nothing is left to do), `person` (a secret or setting only a person can change) or `retry` (nothing a change would fix) |
| `cause` | One sentence: what failed and why |
| `evidence` | The log lines and `file:line` references it rests on |
| `fix` | What to change, as a task for whoever makes it |
| `files` | The paths involved, in the place `where` names |
| `body` | For `pr`: the text to add to the pull request's description |
| `waitsOn` | For `wait`: `{ pr, repo? }`, the pull request to wait for |
| `sameAs` | The id of a fix in `known` that already covers this cause, when there is one |

`hq.mjs diagnosis-post <repairId> <file>` sends it, and HQ acts on `where`:

- `code` and `test` go to Patch on the mission's pull request, with the reading. A test Patch changes
  is flagged for a person on the mission.
- `pr`: HQ adds `body` to the pull request's description itself (no agent of the crew may edit one)
  and sends Iris to review again.
- `repo`, `crew` and `hq` get a mission of their own in the repo the cause is in. HQ runs the failed step
  again with that fix (the crew from the fix's branch, when the fix is in the crew; once it has landed,
  otherwise), sends the new log back to Patch on the fix if it still fails, and keeps the fix applied to
  the mission's runs until it lands. Other missions that fail for the same cause (`sameAs`) wait on the
  one fix and run again with it.
- `wait`: HQ holds the mission until the named pull request lands (when it is one of HQ's missions),
  then runs it again. `moot`: HQ closes a mission that has no pull request, with the reason.
- `person` stops the mission for a person, with what to do. `retry` runs the step again.

Radar changes nothing itself. A smoke test whose Scout run breaks before testing goes the same way, as
it has since 1.12.

## Models

With Agent HQ, right before each agent step the workflow asks HQ which model you chose for that agent (`hq.mjs model
<agent>`, the **Models** card in HQ's Spend view) and uses it; with no choice saved, or HQ unreachable, the
repo variable `AGENT_MODEL_<AGENT>` applies, then the workflow's default. Off GitHub Actions
(`scripts/run/<agent>.sh`), the last fallback is the agent's entry in the repo's own
`.github/agents/models.default.json` when it has one (`{ "bolt": "claude-opus-5-5", … }`; agents it leaves
out keep the crew's default), then in `scripts/run/models.default.json`, the crew's table; an agent missing
from both stops the run. A repo that shows its defaults somewhere (a settings page) can read that same file,
so it keeps one table. `hq.mjs model <agent> --default` prints the model by that whole order (HQ, then
`AGENT_MODEL_<AGENT>` from the environment, then the repo's table, then the crew's), and fails for an agent
missing from both tables, or when the repo's file is not a valid JSON object; the sandbox runs use it, and a workflow can too in place of
its own default. A change in HQ reaches the next
run of every agent in every repo. Without an HQ, the variable is how you choose.

Radar and Scout can have a model of their own for each task (Setup › Models › Set Radar per task). Their
sandbox runs ask HQ by the task's key, `radar:<mode>` or `scout:<mode>` (`MODEL_KEY`, which `pick_model`
and `pick_effort` use in place of the agent's name), and HQ answers with the task's own choice, else its
default, else the agent's. The fallbacks after HQ are the agent's: `AGENT_MODEL_RADAR`, then the tables'
`radar`.

The model's name decides which CLI runs it. On HQ's sandbox runs, a `gemini-*` model starts `gemini -p`
and any other starts `claude -p`. Iris, Nova, Radar and defined agents ask HQ with
`hq.mjs model <agent> --gemini`, which keeps a Gemini choice. Scout and the GitHub Actions workflows can
only start Claude, and Bolt, Patch and Rocket wait until Gemini has been tried on Radar and Iris
([gemini-trial.md](gemini-trial.md)), so they ask without `--gemini`: HQ's Gemini choice is left out, the
log says so (`Model from Agent HQ for scout: gemini-2.5-pro not used, …`), and they use their fallback
model. A `gemini-*` set in `AGENT_MODEL_<AGENT>` or a table is not checked this way: it reaches those runs
as written. Scout then stops before it starts the agent and says why, as the Playwright MCP server it needs
can only be given to Claude. On the workflows Claude fails on it. On Bolt, Patch and Rocket it starts
Gemini, which is how an operator can try one of them in a single sandbox before the gate is lifted. A
defined agent on the web stops whatever set its Gemini model: its run takes Bash, sub-agents and MCP
servers away with Claude flags. A Gemini run needs the `gemini` CLI and `GEMINI_API_KEY` in the sandbox, and a firewall
that allows `generativelanguage.googleapis.com`. Without the CLI or the key, the run stops and says which is
missing; an agent going over Nova's draft is left out instead, and Nova's run goes on.
Spend gets a Gemini run's tokens and a cost worked out from the price table in
`scripts/agents/usage.mjs` (`GEMINI_PRICES`; the CLI reports no cost), billed as `api`. Each model the run
routed to is priced at the rate of the day the run ended, so a price that changes on a date (Gemini 3.6 and
3.8 Flash are at half price through 2026-12-31) is counted as Google billed it.

On HQ's sandbox runs, the effort level picked in HQ for the run's agent or task (`hq.mjs effort <key>`), else
`AGENT_EFFORT_<AGENT>` (`low`, `medium`, `high`, `xhigh` or `max`), sets the agent's effort level
(`claude --effort`); with neither, Claude uses its own default. The usage sent to HQ carries it as
`effort` when set. A Gemini run takes no effort level and ignores it.

## Releasing the crew

Every change lands on `main` by PR, and a PR that changes how the crew behaves adds one file under
`changes/` ([the format](../changes/README.md)). No PR edits `VERSION` or `CHANGELOG.md`: when nearly every
one did, any two that waited together conflicted. When an entry reaches `main`, the release workflow
(`.github/workflows/release.yml`) works out the version from the entries added since the last release
(`scripts/release/assemble.mjs`: the largest `bump:` among them, patch by default), writes `VERSION` and
`CHANGELOG.md` into a release commit on top of `main`, tags that commit `v<version>` and moves the major
tag (`v1`) to it. `main` itself is not written (its ruleset takes pull requests only), so the release
commit belongs to its tag: read the current changelog at `v1`.

Callers pin `@v1` and HQ's sandboxes run the crew at `v1` (the crew ref in Setup, Runners), so a release
reaches every repo at its next run. The version tags (`v1.9.1`) never move: to go back, set HQ's crew ref
to the earlier one. A merge that adds no change entry releases nothing. For a breaking change (a new
required field in `crew.json`, a renamed input), raise `VERSION` on `main` to the next major version by
hand in a PR (a `VERSION` above the last release is released as written), move callers over repo by repo,
and keep `v1` until the last one has moved. The setup step prints `VERSION`.

By hand, if it is ever needed: `git tag -f v1 && git push -f origin v1`.

## Trying a change before releasing

Point one repo's caller at your branch (`uses: vehicle-care-network/agent-crew/.github/workflows/scout-qa.yml@my-branch`)
in a PR, trigger the agent there, then switch the caller back to `@v1` before merging.

## Access

This repo is public and holds no secrets, so any repo on GitHub can call its workflows and its setup
action. Each repo brings its own Claude credential (a repo or organization secret) and, when it has one,
its own Agent HQ (the variable `AGENT_HQ_URL`), which a run reaches with its GitHub OIDC token: no HQ
secret is stored anywhere. With no `AGENT_HQ_URL`, a run talks to GitHub and Claude only.

**Secrets reach the crew only if the caller passes them.** GitHub honours `secrets: inherit` only within
one organization. From anywhere else it passes nothing, the Claude step sees empty credentials and every
agent fails with "Environment variable validation failed", however the repo's secret is set. So the
callers in `templates/` pass them by name, which works everywhere:

```yaml
    secrets:
      CLAUDE_CODE_OAUTH_TOKEN: ${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}
      ANTHROPIC_API_KEY: ${{ secrets.ANTHROPIC_API_KEY }}
```

The reusable workflows declare both under `on.workflow_call.secrets` (optional), so a caller may pass
either or both.

With Agent HQ, three repo or organization variables say whose HQ it is:

| Variable | What it is | Default |
| --- | --- | --- |
| `AGENT_HQ_URL` | Your HQ's address. Unset, the crew runs without one. | none |
| `AGENT_HQ_BOT` | The slug of your HQ GitHub App, allowed to start runs. | `vcn-agent-hq` |
| `AGENT_HQ_BOT_EMAIL` | The App's commit identity, `<user id>+<slug>[bot]@users.noreply.github.com`, on Bolt's, Patch's and Rocket's commits. | the `vcn-agent-hq` App's |

HQ itself decides which owners' runs it trusts, and branch protection on a private personal repo needs
GitHub Pro.

## Forking

The reusable workflows load the setup action from this repo by name (`uses: vehicle-care-network/agent-crew@v1`;
GitHub allows no variable there), so a fork that changes scripts or briefs must point at itself:

```bash
git grep -l 'vehicle-care-network/agent-crew' | xargs perl -pi -e 's#vehicle-care-network/agent-crew#YOUR-ORG/agent-crew#g'
```

Then release it (land a change entry on `main`, or `git tag v1 && git push origin v1`) and use your fork's
`templates/` in your repos.
