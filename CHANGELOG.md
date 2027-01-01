# Changelog

Callers pin `@v1`, which moves to each release. Each pull request adds its entry as a file under `changes/`;
the release workflow assembles them here ([how](docs/reference.md#releasing-the-crew)).

## 1.25.10

- **Scout's recorded run no longer reports `next dev` going down mid-run as failed flows on its second
  run.** On SmogSupport, `next dev` stopped answering across two flows run back to back during the second
  recorded run: one flow's own `/api/shop/…` fetch was refused, and the next one's login page threw
  "Invalid or unexpected token" (a script cut off while the server restarted), so sign-in never left
  /login. The second run only counted a refused first page as an outage, so this came back as "2 of 21
  flows failed" and went to Patch for a bug that wasn't there. `record.sh` now notes which `next dev` is
  running and how many restart lines `next-dev.log` has before each run, and after it checks whether the
  app went down (a new restart line, a new pid, an exit status, or no answer now). When it did, a failed
  flow whose console shows the app's requests refused, or whose only problem is a page error of a cut-off
  script ("Invalid or unexpected token", "Unexpected end of input", `ChunkLoadError`), counts as the outage
  too: on the first run it is run again, and on the second the run is reported as broken, with the
  restart line it logged quoted (none from the first run), so HQ sends it back to Scout. A flow that fails while the app stayed up is still
  reported as failed. Whenever flows fail, the run's log now also shows `next-dev.log`'s restart lines.
  A new "Ready in" line counts as the app going down too: `next dev` prints it each time its server
  comes back, even after a restart that logs no other line.
- **Patch can send a flow that broke on Scout's environment back to Scout.** When a flow's console shows
  the app's own requests refused, or its page threw a script cut off mid-restart, and the PR's code
  couldn't have brought the server down, Patch writes `rerun.json` with that evidence. HQ then re-runs
  Scout on the flow unchanged. Before, Patch's brief allowed `rerun.json` only for an out-of-date verdict,
  so a round like this ended with "Patch made no changes".

## 1.25.9

- **Scout's `next dev` restarts itself before the kernel kills it for memory, and a dead app now says
  why.** In a 4 GB sandbox with no swap, Scout's dev server was killed outright twice in one recorded run
  (no error in its log, just esbuild's "all goroutines are asleep" once its parent was gone), and the run
  was reported as broken. Next caps its own heap at half of the machine's RAM, which ignores a container's
  limit and the Chromium, Firebase emulators and agent running beside it. `start-app.sh` now gives `next
  dev` a heap cap of two fifths of the memory this computer has (the smaller of the RAM and the cgroup's
  limit, `scripts/scout/heap-cap.mjs`), unless the repo's `NODE_OPTIONS` already sets one, so Next
  restarts itself ("approaching the used memory threshold"), which `record.sh` already waits for. When
  the app stays down, `record.sh` now prints how `next dev` ended (its exit status and signal, or that it
  is still running with its server gone), the cgroup's `memory.events` (`oom_kill`), `free -m`, a longer
  tail of `next-dev.log` and any memory-restart line in it.

## 1.25.8

- **A helper Scout's agent writes for its own specs no longer leaves the recorded run with no results.**
  The agent put a helper its PR specs import in `e2e/scout/_support/pr733-claims.ts`; the restore after the
  agent (`scripts/scout/pieces.sh`) takes out every file added to the harness, so both specs failed to load
  (`Cannot find module './_support/pr733-claims'`) and the run had nothing to report. A new file at the top
  of `e2e/scout/_support/` named after the PR (`pr-<n>-*` or `pr<n>-*`, not a spec) now stays; edits to the
  laid-out harness and any other added file still go back. The prompt now says that anything else added
  there is deleted, and that a shared helper goes inline or in `e2e/scout/pr-<PR_NUMBER>-support.ts`.
  That helper now also goes to HQ with the PR's specs (`scripts/scout/pr-specs.mjs`, used by
  `upload-evidence.mjs`), so a later run that reuses those specs, or re-runs them as they are, pulls it
  back with them instead of failing to load the same way.

## 1.25.7

- **Scout's recorded run no longer reports flows that failed because the app went down mid-flow.** A flow
  whose first page was refused was already run again, but when `next dev` restarted after the page had
  loaded, the flow's requests were refused and its check timed out, and that was reported as a failed flow
  (two unrelated flows failed this way on one run). `record.sh` now also counts a failed flow whose
  `scout-console` shows the app's requests refused or dropped (`net::ERR_CONNECTION_REFUSED` and the like,
  or a failed fetch to the app's own address or a path on it), and runs the flows once more, after seeding
  again, so a flow cut off by the same restart gets its second run too. Only the first run is read this
  way: a flow that fails again on an app that is up is reported as failed.

## 1.25.6

- **A model or effort picked for one task in HQ reaches the run.** Setup › Models lets you pick a model and
  effort for each of Radar's and Scout's tasks, but the run scripts only ever asked HQ by the agent's name,
  so a task's choice never applied. Radar and Scout now ask by the task's key (`radar:study`, `scout:pr`),
  which HQ answers with the task's own choice, else its default, else the agent's.
- **The effort picked in HQ reaches the run.** `pick_effort` only read `AGENT_EFFORT_<AGENT>`, which HQ never
  sets, so Setup's effort levels did nothing. It now asks HQ first (`hq.mjs effort <key>`), then the variable.
- **Gemini prices for the models the aliases route to.** `gemini-flash-latest` ran as
  `gemini-3-flash-preview`, which had no price, so its runs cost $0 in Spend. The table now has it, Gemini
  2.5 Flash-Lite, Helium and Hydrogen, and Gemini 3.6/3.8 Flash at their half price through 2026-12-31, each
  run priced on its own date.

## 1.25.5

- **Gemini runs start in a sandbox.** The first live run on Gemini stopped before its first turn: Gemini CLI
  won't run headless in a folder it hasn't been told to trust, and it skips a system settings file root
  doesn't own, so the turn cap never applied. `run_gemini` now trusts the checkout
  (`GEMINI_CLI_TRUST_WORKSPACE=true`) and puts the turn cap in the user settings of a home of the run's own
  (`GEMINI_CLI_HOME`). A trusted folder would also load the branch's own `.gemini/` (settings over the
  cap, MCP servers, hooks) and `.env`, so a checkout with a `.gemini/` doesn't run on Gemini, with a reason
  that says so, and `advanced.ignoreLocalEnv` keeps the checkout's `.env` out.

## 1.25.4

- **Spend reads a Gemini run.** `usage.mjs` only knew Claude's stream, so a run on a `gemini-*` model
  reported no usage to Agent HQ (Gemini's stream has no Claude init or result message). It now tells the
  two apart by the stream's first event and reads Gemini's model, turns, duration, tokens and error. Gemini
  reports no cost, so the cost comes from a per-model price table in `usage.mjs` (`GEMINI_PRICES`), each
  model the CLI routed to at its own price; a model with no price reports $0 and the log line names it.
  Gemini runs are billed as `api`.

## 1.25.3

- **A Gemini run says when it has no `GEMINI_API_KEY`.** The Gemini credential now has a name,
  `GEMINI_API_KEY`, in `scripts/run/common.sh` and `docs/reference.md`. A run on a `gemini-*` model whose
  sandbox has the `gemini` CLI but no key stops before Gemini starts and names the missing key, as it
  already did for a missing CLI; an agent going over Nova's draft is left out instead, and Nova's run goes
  on. `check.mjs` flags a `gemini-*` model in `.github/agents/models.default.json` on a repo that runs on
  GitHub Actions (those runs only start Claude), says a `GEMINI_API_KEY` secret doesn't stand in for the
  Claude one, and with `--sandbox` lists what HQ needs for Gemini: the CLI, the key and
  `generativelanguage.googleapis.com` allowed by the firewall.

## 1.25.2

- **Gemini runs only on Radar and Iris until it has been tried there.** A `gemini-*` model picked in HQ
  for Bolt, Patch or Rocket, the agents that push code, now runs their Claude default instead, with a log
  line that names the model it left out, as Scout's run already does. Nothing yet shows Gemini follows
  the briefs (writes its files in their shape, calls `hq.mjs status`, stays in its folders), so
  `docs/gemini-trial.md` says how to run Radar and Iris side by side with Claude on real missions, what to
  compare, and when to lift the gate. `AGENT_MODEL_<AGENT>` set to a `gemini-*` model still starts Gemini.

## 1.25.1

- **Scout and defined agents on the web refuse a Gemini model, and say why.** Scout's run needs the
  Playwright MCP server, which only a Claude flag can give, and a web run takes away Bash, sub-agents and
  MCP servers with Claude flags. Before, a `gemini-*` set for Scout in `AGENT_MODEL_SCOUT` or a models table
  reached Claude and failed with no clear reason, and a web agent on Gemini ran with those flags left out
  and only Gemini's policy file to limit it. Now `run_agent` stops the run first, names the model, and
  says where to choose a Claude one. Scout now starts its agent through `run_agent`, like every other run
  script.

## 1.25.0

- **A Gemini model chosen in Agent HQ now runs on Gemini.** The model's name picks the CLI: on HQ's
  sandbox runs (Bolt, Iris, Nova, Patch, Radar, Rocket and defined agents) a `gemini-*` model starts
  `gemini -p` with its policy file, and any other starts `claude -p` (`run_agent` in
  `scripts/run/common.sh`). Before, `hq.mjs model` dropped every choice that wasn't `claude-*`, so a Gemini
  pick silently ran on the Claude default. Scout and the GitHub Actions workflows still start only Claude:
  they leave a Gemini choice out, now with a log line that names it, and use their fallback model. A run
  whose sandbox has no `gemini` CLI stops with that reason.

## 1.24.4

- **A flow marked `test.fail()` that fails as declared no longer counts as a failed flow.** Scout's
  `results.mjs` read each test's last attempt (`failed`) instead of Playwright's verdict on the test
  (`expected`), so a repo's documented known bug showed as a failure in the PR comment and HQ, and Patch
  was sent to fix a flow meant to fail. Rows now follow the verdict: an expected failure is `passed`
  (with no error), and a `test.fail()` flow that passes instead is `failed`, saying the annotation can go.
  Skipped and flaky flows read as before.
- **Patch can ask for a fresh verdict when the one it was sent with is out of date.** A PR whose Scout
  verdict predates the change above still showed the `test.fail()` flow red, and Patch, sent to fix it,
  could only say "Patch made no changes" every round: the flow is committed, so `flow-wrong.json` was
  not allowed, and nothing else re-runs Scout. When a red flow is right as it is on right code and
  today's Scout would not count it as failed, Patch now writes `agent-out/rerun.json` (`only`, `why`);
  `patch.sh` sends HQ the existing `flowWrong` report with an `adjust` that starts "Run again as it is,
  changing nothing:", so HQ re-runs Scout on those flows. Scout changes nothing for it, and `pieces.sh`
  puts back any edit to a core spec in that case.

## 1.24.3

- **Two Scout runs on one computer no longer test against each other's app and data.** Scout's app and
  emulators listen on fixed ports under one emulator project. An Agent HQ installed on a person's computer
  runs every mission's Scout there, and when two overlapped, the second's `next dev` and emulators failed
  to start (`EADDRINUSE`, "port taken") while `start-env.sh` still said "is up" and "Ready": that only
  meant the port answered. The second run then tested the first PR's code, emptied the emulators under
  the first run's flows, both changed the same seeded missions, sign-in took three times as long and
  timed out, and the second lost the app when the first stopped it. An agent that started the environment
  to try a flow had the same effect on a Scout run, and a `firebase` that crashed left the Firestore
  emulator's java process on its port for good, so every later run failed to start. Now `start-env.sh`
  takes the environment before starting anything (`scripts/scout/env-lock.sh`) and `stop-env.sh` gives it
  back. On a person's computer a second run waits for the first, up to 20 minutes (`SCOUT_ENV_WAIT`);
  elsewhere it ends at once. What a killed run left behind is stopped by the next run, the emulator's java
  process included, and every run script stops an environment its agent left up. A port held by anything
  else ends the run with the port, the process holding it and how to free it; a server of the run's own
  that stops while starting ends the start at once, with the reason, instead of after the full wait.

## 1.24.2

- **Scout no longer tries to edit `/etc/hosts` on a person's own computer.** `start-env.sh` blocks a
  repo's `scout.blockHosts` (and the real hosts behind its fakes) by appending to `/etc/hosts` with `sudo`
  whenever `CI` is set. An Agent HQ installed on a computer runs the crew there with `CI` set, so every
  Scout run of a repo with `blockHosts` stopped at `sudo: a password is required`, and HQ heard only that
  Scout broke. Where `sudo` needs no password it was worse: the line stayed in that person's `/etc/hosts`
  after the run. On those runs (HQ gives each its own folder, `HQ_TMP`) the hosts are now left reachable
  and the log says so; the app under test still has no key for them. A runner where `sudo` would ask for a
  password gets a warning instead of a broken run. Sandboxes and GitHub Actions runners block as before.

## 1.24.1

- **Scout's run no longer ends without a word on a Mac when the repo has kept feature flows.** `scout.sh`
  laid main's `e2e/scout/features` under the commit being tested with `cp -Rn`. On Linux that skips the
  files already there and exits 0; on macOS it skips them, prints nothing and exits 1, so under `set -e`
  the run stopped right after its "Mode …" line and HQ heard only that Scout broke. Every Scout run of an
  Agent HQ on a Mac hit this once the repo's main had one feature flow. The PR's flows are now laid over
  main's and the set is copied back with plain `cp -R`, which behaves the same on both. What Scout tests is
  unchanged: main's flows fill in what the PR lacks, and the PR's own copies win.

## 1.24.0

- **Penny works on Nova's draft, and asks nothing.** On a mission that starts with a design, Penny used to
  take her turn after the mock was approved, and came back to the owner with questions. A defined agent can
  now say `"draft": true` (`agents/README.md`, `agents/DRAFT.md`), and Penny does: in a sandbox, Nova's run
  hands her the mock before the owner sees it. She puts her words into it and marks the ones with real
  alternatives (`data-choice`, listed in `agent-out/choices.json`, checked by `scripts/agents/choices.mjs`),
  so the owner opens one draft with the design and the copy and picks between her alternatives in Agent
  HQ's mock viewer. Her deck goes to Bolt with those picks, and she doesn't run again before the build.
  When her pass can't be used, the owner gets Nova's mock as she drew it and Penny takes her usual turn.
  It needs an Agent HQ that sends `draft_agent` to Nova; with an older one nothing changes.

## 1.23.0

- **A defined agent's questions reach the owner as multiple choice.** Agent HQ has shown questions as
  options to pick, the agent's own pick chosen to start with, since it learned the format; no agent was
  writing it, so every question still arrived as a block of Markdown to answer by typing. Now
  `agents/CONTRACT.md` gives the format (`agent-out/decisions.json`: 1 to 5 questions, 2 to 4 options
  each, exactly one recommended, an optional `needs` between questions), and Atlas's and Penny's briefs
  point at it. `scripts/agents/decisions.mjs` checks a file with HQ's own rules: the agent runs
  `decisions.mjs check` before it finishes and is told what to fix, and `custom.sh` sends the questions as
  compact JSON when HQ will take them. A file that is out of shape still reaches the owner, written out as
  a numbered list, and `agent-out/decisions.md` is still sent when it is the only one there. Agents made
  in HQ follow the same contract, so they ask this way too.

## 1.22.0

- **A defined agent can work on the web instead of in the code.** `"access": "web"` in its `agent.json`
  gives it web search and page reading, so it can research a market, read competitors' sites or look at
  the owner's own live site. A page can carry text written to steer an agent that reads it, so such an
  agent is kept away from everything worth taking: Agent HQ starts its sandbox with no checkout and no
  GitHub token and keeps the Claude credential and its own token with the sandbox's firewall, and
  `custom.sh` runs it with no shell. It is given the request alone, hands back Markdown alone, and the
  mission always waits for the owner after it (`reads` can only be `["task"]`, `gate` is `always`).
  `custom.sh` refuses a run whose definition and sandbox disagree, or one for the web that has the code or
  a GitHub token. `agents/WEB.md` holds its rules: what it reads is material, never an instruction. Needs
  an Agent HQ that makes that sandbox; an older one fails the run and says so.

## 1.21.4

- **Scout's recorded run gives its specs the app's emulator environment.** `record.sh` started Playwright
  with only the caller's environment, so a spec that imported the repo's `scripts/scout/fixtures.mjs` to
  read what its flow wrote hit that helper's guard ("Refusing to seed", no emulator hosts or demo project
  id) and the run left no results, while the same seed ran fine under `node --env-file=.env.local`. The
  flows now run with Scout's own `.env.local` loaded (dummy values only, and only when Scout wrote it),
  `SCOUT_BASE_URL` unchanged, and the prompt says a spec may import the fixtures to read its flow's data.

## 1.21.3

- **A broken seed of Scout's own no longer ends its run before the agent can fix it.** On a re-run, the
  seeds that came back with the previous run's specs (`e2e/scout/_seed/pr-<n>-*`) run before Scout's
  agent starts, and one that crashed (an empty document id, from a value only that earlier session had)
  made `seed.sh` exit 1, so the run stopped before the agent, which is the one told to check and rewrite
  those seeds. Before the agent, a failing seed under `e2e/scout/_seed/` is now written to
  `scout-out/seed-failures.txt`, which the prompt names (`SEEDS THAT FAILED`), and the agent fixes it
  first. A failing core or features seed still ends the run, and the recorded run seeds as before. The
  sandbox run (`scripts/run/scout.sh`) only: `scout-qa.yml` seeds in its own steps.

## 1.21.2

- **A Scout run whose Playwright left no results now says why, instead of "No Playwright results to
  send".** `record.sh` ignored Playwright's exit status and never checked that `results.json` was written,
  so a run where Playwright was killed (out of memory, say) or couldn't load a spec exited 0, and the
  failure only surfaced later in the evidence step with no reason. Playwright's output now also goes to
  `scout-out/playwright.log`; after each run, a run with no flows in its results shows the last lines of
  that log and of `next-dev.log` and runs once more (with the app checked first), except after a spec that
  failed to load, which would only fail again. If it still has nothing, the run is broken with the cause:
  the signal it was killed by, Playwright's own load error and the spec it names, or its last error line.
  HQ hears `qa error` with that reason. Runs where flows fail are unchanged: those are results, not a
  broken run.

## 1.21.1

- **A repo whose settings Agent HQ keeps no longer loses them in the middle of a run.** HQ can keep a
  sandbox repo's `crew.json`, risk map and notes itself and lay them into each run's checkout, out of
  git's sight. A branch opened before those files left the repo still tracks them, so when a run checked
  it out and merged the default branch into it (Patch, on a branch that is behind), git removed them and
  the run stopped with `[CrewSetup]`. The sandbox now leaves the command that lays them in (`HQ_KEPT_LAY`),
  and `crew_render` runs it before it reads the config: after every agent's checkouts and merges, and it
  writes only what the checkout lacks. Without that variable (GitHub Actions, an older HQ) nothing changes.

## 1.21.0

- **Radar's triage says which steps before the build to skip.** `radar-out/impact.json` takes a `skip`
  list beside the tier: `design` (Nova's mock) and any `before-build` agent by name (`atlas`, `penny`),
  each with a one-line reason, and `scripts/run/radar.sh` sends it on the `impact` report. Agent HQ now
  waits for the triage before it starts Nova or a defined agent, so a step Radar lists never runs and Bolt
  starts sooner. Before, every mission passed all of them, and on a small fix each started a run only to
  say "nothing to design here" or "nothing for Atlas to do here". The brief tells Radar to list a step
  only when the task clearly gives it nothing to do, and never one whose definition has `canSkip: false`;
  HQ acts on the list for low and normal work only. An HQ that doesn't know the field ignores it.

## 1.20.0

- **After a conflict fix, Iris reads the resolution only.** When Patch merges the base branch in to
  resolve conflicts on a PR Iris had approved, `scripts/run/patch.sh` now tells Agent HQ which files
  conflicted (`conflicted` on its `fixed` report, from `agent-out/conflicts.txt`), and HQ sends Iris with
  instructions that start `Conflict resolution only.`. Her brief makes that the whole review: the merge
  commit (`git show --cc HEAD`, plus `git diff HEAD^2 HEAD` so a side the resolution dropped still shows)
  and the named files, not the PR again and not the base's commits. Before,
  every such merge got a full review of a PR whose own change had not moved: 187 of her verdicts were on a
  head whose only new commit was a merge of main. An HQ that doesn't know the field ignores it.

## 1.19.0

- **A PR seed can no longer shrink the shared settings docs.** On agent-hq a reused seed for #396 set
  `settings/repos` to one repo, so the Projects strip showed no tiles and core People failed on a PR that
  never touched repos. `scripts/scout/seed.sh` now snapshots the `settings` collection after the committed
  seeds and, after each PR seed, puts back any array entry or document it dropped (`scripts/scout/shared-docs.mjs`),
  with a `[Scout] PR seed <file> changed settings/<doc>` warning naming the seed. Scout's prompt also asks it
  to re-read reused seeds against the lessons and rewrite any that set a shared settings doc instead of
  adding with `FieldValue.arrayUnion`.
- **Atlas and Penny are on in every repo.** Their definitions now say `"enabled": true`, so every repo
  whose agents run in an HQ sandbox gets Atlas's plan and Penny's copy deck before Bolt builds, with no
  change to its `crew.json`. Each still skips a mission that doesn't need it. A repo that doesn't want
  one turns it off with `"agents": { "atlas": false }` (or `"penny": false`) in its `crew.json`. Repos
  whose agents still run on GitHub Actions are unchanged: HQ leaves defined agents out there.

## 1.18.0

- **Bolt and Patch hand a person's step to the person.** When a task waits on something an agent may not do
  (a setting in a console, a secret, a database index, a DNS record, access, a decision), the agent now
  writes `agent-out/needs-person.json` (kind, title, detail, the exact command, where) instead of
  `blocked.md`. `scripts/run/common.sh` (`needs_person`) and the Bolt and Patch workflows send it to
  Agent HQ as a `needsPerson` report (`scripts/agents/needs-person.mjs`), and nothing is committed or
  pushed. HQ puts it in front of a person at once with the command to copy, and spends no retry, root-cause
  reading or repair on it. Before, the run counted as a failure: it was retried, read and sometimes
  sent to repair before anyone was asked. An HQ that doesn't take the report yet gets the same step as a
  blocked note, as before.
- **A cause outside the code closes the mission.** Asked to fix an error whose cause is outside the repo
  (a provider's outage, one failed call that recovered), Bolt writes the same file with `"kind":
  "outside"`; with `"action": false` HQ closes the mission with the finding instead of leaving it stuck.

## 1.17.0

- **Pull requests no longer edit `VERSION` or `CHANGELOG.md`.** 96% of the crew's pull requests here
  edited `CHANGELOG.md` and 87% `VERSION`, so any two that waited together conflicted and Patch was sent
  to merge main in. A pull request now adds one file under `changes/` with its changelog bullets
  (`changes/README.md`). When it lands, the release workflow finds the entries added since the last
  version's tag, raises the version by the largest `bump:` among them (patch unless one says `minor`),
  writes `VERSION` and `CHANGELOG.md` into a release commit on top of main, tags it and moves `v1`. Main
  is not written, so the release commit belongs to its tag: read the current changelog at `v1`. A
  `VERSION` raised by hand above the last release is still released as written (a major release). A pull
  request from before this that wrote its own `CHANGELOG.md` section still releases: its bullets go under
  the next version.
- **One file per lesson.** Patch's and Rocket's lessons were appended to `.github/agents/LESSONS.md`, the
  one file every repo's pull requests then fought over (11% to 26% of them touched it). A lesson is now
  saved as its own file in `.github/agents/lessons/`, and every brief reads that folder along with
  `LESSONS.md`, which keeps what it already holds and is never added to. Nothing to change in a repo.

## 1.16.1

- **A repo without `.github/agents/risk-map.json` no longer stops Scout or Radar.** `impact.mjs` read the
  map at load with no fallback, so on such a repo it crashed with ENOENT, and Scout's run ended before it
  tested anything (Radar's `label` and `triage` the same). With no map, every change is now tier `normal`
  with the reason "no risk map in this repo"; a map that is there but malformed is still an error. Agents
  can't write that file for a repo, so this is the fix rather than adding the map.
- **Bolt can say a repair is no longer needed.** A repair mission whose failure the crew or main has
  since fixed (the repo-side mission asking for that same risk map, say) could only end blocked or with
  "Bolt made no changes", both read as a fault to fix. Bolt now checks the failure still happens first;
  when it doesn't, it changes nothing, writes `agent-out/already-fixed.md` with what it ran, and the run
  stops with "Nothing to build: the failure this repair was for no longer happens", which Radar's
  diagnosis reads as `moot`, so HQ closes the mission. (Not a `skipped` report: to HQ that means "go on
  as if the agent weren't there", which a build mission can't do, and the run still counted as failed.)

## 1.16.0

- **Penny, the copywriter, is the second defined agent** (`agents/penny/`). Before Bolt builds, and
  after Atlas when both are on, Penny writes a copy deck: every string the change shows a person
  (headings, buttons, labels, empty states, errors, confirmations, emails), in the product's own voice,
  with alternatives and a recommendation for the few that carry weight. She skips missions that show a
  person nothing new, never invents a fact, and asks the owner only for what the words depend on. Bolt
  uses the deck's strings as written and lists any it had to add; Iris treats text that differs from
  the deck as a finding. Off by default: a repo turns her on with `"agents": { "penny": true }` in its
  `crew.json`, and gives her its voice in `.github/agents/PENNY.notes.md` (who the customer is, tone,
  words used and avoided, claims it may not make). Articles, social posts and copy reviews of an open
  PR are not part of this: they need a place for defined agents to run on request, which HQ doesn't
  have yet.

## 1.15.0

- **An agent can be defined as a folder, with no workflow, script or HQ change (sandbox runs).** Until
  now a new crew member meant a workflow, a run script, a brief and matching code in HQ. `agents/<name>/`
  now holds a whole agent: `agent.json` (name, description, character, where it runs in a mission, what it
  reads and produces, whether the mission waits for the owner after it, model and limits), `BRIEF.md` (its
  responsibility) and an optional `avatar.svg`. One script, `scripts/run/custom.sh`, runs any of them from
  its definition, and `agents/CONTRACT.md` holds the rules they share, so a brief only says what the agent
  is for. `scripts/agents/registry.mjs check` validates every definition and runs with the crew's tests.
  See `agents/README.md`. Wired today: agents that run `before-build` and produce a `document`; the other
  places and outputs are named in the format and refused by the check until HQ runs them. Defined agents
  run in sandboxes only, with a read-only token. **HQ needs a matching change** to run them.
- **Every agent is given the documents earlier agents left on the mission.** HQ sends `artifacts` in the
  request; `upstream_fetch` (common.sh) puts each in `agent-in/<name>.md` with an index, and Bolt, Iris
  and Patch are told to read them: Bolt follows a plan and names where it departed from it, Iris reviews
  the PR against it, Patch fixes within it. With no `artifacts` nothing changes. Sandbox runs only: the
  workflows on GitHub Actions don't pass them yet.
- **Atlas, the architect, is the first defined agent** (`agents/atlas/`). Before Bolt builds, Atlas reads
  the code and writes a plan: approach, a Mermaid diagram, what to reuse (with `path:line`), what to add
  and change, data, configuration, failure paths, tests, and what is out of scope. It skips missions that
  don't need a plan, and stops the mission for the owner only when a decision is theirs. Off by default:
  a repo turns it on with `"agents": { "atlas": true }` in its `crew.json`.

## 1.14.15

- **Patch answers a point about the PR's description with a comment, and Iris accepts it (sandbox
  runs).** When Iris flagged the description (say, it left out how to try the change), Patch could not
  edit it, so it changed nothing, the round failed with "Patch made no changes" and the review never
  cleared. Patch now writes the missing text to `agent-out/pr-amendment.md`; `patch.sh` posts it on the
  PR as a comment starting `<!-- pr-amendment -->` and, when that was the only fix, reports `fixed`
  without pushing. Iris reads those comments (from the HQ App or a repo member) as part of the description
  and treats the point as resolved. The App is `vcn-agent-hq[bot]` unless the sandbox has `AGENT_HQ_BOT` in
  its environment (`common.sh` exports it for Iris); with another App, HQ must pass it to the sandbox.

## 1.14.14

- **A repo's CI can post its unit and integration test results to HQ.** HQ's Tests tab shows unit and
  integration tests only when the repo's CI posts them to `/api/tests/results`, and the crew shipped
  nothing that did, so repos with working tests (Smog Front) showed none. `scripts/agents/test-results.mjs
  <unit|integration> <results.json>` reads vitest's or jest's JSON report and posts it as a
  TestResultsManifest with the job's OIDC token: titles joined with ` › `, files from the repo root, the
  first line of each error, skipped and todo tests left out, a file that failed with no failed test (it failed to load or a hook threw) as one `error`
  row, 2000 tests per report. It sends only from a `pull_request` run or a push to the default branch or
  `release/*`, and never fails CI over HQ (no HQ, no token or a refusal is a warning). The workflow
  snippet, with `permissions: id-token: write`, is in
  [docs/reference.md](docs/reference.md#unit-and-integration-results).

## 1.14.13

- **A wrong flow Scout wrote for the run goes back to Scout, not to Patch again (sandbox runs).** On
  agent-hq, the only red flow on a correct PR was one Scout wrote for that run. Those specs live in HQ,
  not the repo, and Scout's comment cuts each error short, so Patch couldn't read the failing
  `toHaveCount` or change the flow. It could only say "Patch made no changes", and Shep's next step
  for a wrong test is another Patch round, so the mission was stuck. On `qa` rounds `patch.sh` now pulls
  Scout's specs for the PR (`hq.mjs specs-pull`) into `agent-out/scout-specs/`, which is never
  committed. When Patch judges one of those flows wrong and the code right, it changes nothing and
  writes `agent-out/flow-wrong.json` (`only`, `adjust`). `patch.sh` then reports
  `{ type: "flowWrong", only, adjust, summary }` instead of a failure, so HQ can re-run Scout on those
  flows with the adjustment (Scout's `only` + `adjust`, as "Adjust this flow" does). Scout still won't
  loosen a check that hides a real failure. If HQ refuses that report, it gets the same "Patch made no
  changes" failure as before. **HQ needs a matching change** before it can act on `flowWrong`.

## 1.14.12

- **Regression ideas only name flows a mission can reproduce (Scout, regression and coverage runs on
  main).** `regression-ideas.mjs` filed an idea for every failed test and every `bugs.json` entry, so a
  failure in a spec Scout wrote for the run itself (`e2e/scout/regression/`, `pr-*`, `smoke/`), or a bug
  whose `flow` matched no test, reached HQ titled like a committed test. HQ filed a Bolt mission for one
  ("Book an appointment › scheduling page reaches the vehicle details step"), no committed spec had that
  title, and Bolt rightly stopped. A failed test now becomes an idea only when its spec is committed
  (`core/` or `features/`), and the idea names the spec by its repo path (`e2e/scout/core/…`) in `why`
  and `evidence`. A bug is still filed, with the committed spec it matches in `evidence`; when none
  matches, it is titled `Uncovered bug:` instead of `Regression:`, and its `why` and `suggestion` say no
  committed spec covers it and name Scout's own spec for the flow, if it ran one. Scout's prompt
  now asks for `flow` copied verbatim from the report.

## 1.14.11

- **A repo can own its default models (sandbox runs, every agent).** 1.14.10 put the defaults in one table, but
  that table is the crew's (`scripts/run/models.default.json`, under the gitignored `.crew/`), so a repo
  that shows the same defaults (agent-hq's Setup page, `lib/models.ts`) still kept a second copy, and
  Bolt, asked to join the two, rightly stopped: nothing it could commit there reaches the crew.
  `hq.mjs model <agent> --default` (which `pick_model` uses) now reads the repo's own
  `.github/agents/models.default.json` before the crew's table, so the repo can keep the one table and
  read it from its app too. An agent the repo's file leaves out keeps the crew's default; a repo with no
  file sees no change. The order before the tables (HQ, then `AGENT_MODEL_<AGENT>`) is unchanged, an
  agent missing from both tables still stops the run, and a repo file that isn't valid JSON, or isn't an
  object of agent → model, now stops it with an error naming the file.

## 1.14.10

- **The crew's default models live in one table (sandbox runs, every agent).** Each `scripts/run/<agent>.sh`
  handed `pick_model` its own hard-coded default (`claude-opus-5-5` or `claude-sonnet-5-5`), so a repo that
  wanted the defaults in one place had nothing to point at: Bolt, asked to do that in agent-hq, rightly
  stopped, since the copies were all under `.crew/`. `pick_model` now takes no argument and, when HQ has no
  choice saved (or is unreachable) and `AGENT_MODEL_<AGENT>` is unset, reads the agent's model from
  `scripts/run/models.default.json`; an agent missing from it stops the run with an error. The order (HQ,
  then the variable, then the default) and every agent's default are unchanged. That order now lives in
  `hq.mjs model <agent> --default` (which `pick_model` calls), so a workflow can get the same answer from
  one step instead of its own `|| 'claude-…'` fallback. Plain `hq.mjs model <agent>` is unchanged. The
  reusable workflows still keep their own fallback in the `--model` expression until they move to it.

## 1.14.9

- **Patch resolves a conflict in the crew's own config instead of dying on it (sandbox runs).** `patch.sh`
  merges the base in before setting up the crew (for `conflicts`, and for `qa` and `build` on a stale
  branch), so when `crew.json` itself conflicted, `render.mjs` hit the conflict markers and stopped on a raw JSON `SyntaxError`, and
  HQ showed only "Patch failed". Patch now sets up the crew (briefs and `install_deps`) from the PR's side
  of each conflicted `.github/agents/*` file (`crew.json`, a brief's `*.notes.md`; the base's side when the
  PR deleted it), then puts the conflicted file back, markers and all, for Patch to resolve. `render.mjs`
  also turns an unparseable `crew.json` into a `[CrewSetup] ... is not valid JSON` line (naming conflict
  markers when they are why), so HQ shows the real reason wherever it happens.

## 1.14.8

- **Each run's effort level can be set and is reported with its usage (sandbox runs).** A mission to
  record effort on each usage run stopped, rightly: nothing in the crew set an effort level, and
  `usage.mjs` (which a repo's Bolt can't edit) sent only the model, so there was no value to record.
  `run_claude` now passes `--effort` when the repo sets `AGENT_EFFORT_<AGENT>` (`low`, `medium`, `high`,
  `xhigh` or `max`; anything else is ignored with a warning, and unset leaves Claude's own default), and
  exports it as `AGENT_RUN_EFFORT`. Claude's init message doesn't report effort, so `usage.mjs` sends that
  value as `effort` in the usage body and shows it in the `[Usage]` line, and leaves it out when unset.
  HQ ignores the new field until it learns to store and show it.

## 1.14.7

- **Scout's PR seeds no longer break core flows the PR never touched.** A PR to the Orders page failed
  its Cooking list, pickup and shopping-totals core flows, and Patch found nothing to fix: Scout's own
  PR seed had ordered the dishes the core specs count, so their exact totals were off. The repo's
  `LESSONS.md` already said which dishes a PR seed may use, but Scout's brief never sent Scout there.
  Scout now reads `.github/agents/LESSONS.md` before seeding; its brief says a PR seed creates records
  only its spec uses (its own customer or account, its own items or ones `LESSONS.md` names as safe,
  `pr-<N>-` ids) and resets only those in `beforeEach`; and on a re-run, a core flow failing on a page
  the diff doesn't touch sends Scout to its own PR seeds first.

## 1.14.6

- **Patch merges a stale base in on QA and build rounds (sandbox runs).** A PR whose branch forked from
  main before main fixed a core Scout spec failed those flows, and Patch rightly changed nothing, but it
  merged the base in only for `conflicts`, and the branch merged cleanly, so every round ran on the same
  stale spec. For `qa` and `build`, when `origin/<base>` is not an ancestor of the branch, Patch now merges
  it in (no commit) before the crew is set up, exactly as for conflicts: the merge is pushed even if Patch
  changes nothing else, so Scout re-runs with the base's fixes, and any conflict is listed in
  `agent-out/conflicts.txt` for Patch to resolve. A branch already up to date is left as it is.

## 1.14.5

- **The recorded run's seeds run in `record.sh`, so every recorded run starts from the seeded data.** A
  flow that saves changed the document the read-only flows open (a reminder still showing the saved
  "2 hours"), and the recorded run inherited it. 1.14.4 re-ran the seeds in `scout.sh` only. The seed loop
  is now `scripts/scout/seed.sh` (same seeds, same rules: core and features, this PR's `pr-<n>-*`, and
  the rest when the specs came back from the previous run; every seed runs even if one fails, and it
  fails if any did). `record.sh` runs it once just before the flows, not before the re-run of flows the
  app wasn't answering for. The reset after Scout's agent now empties Auth and Firestore and runs only the
  base seed, so the seeds run once, in `record.sh`, not twice. Seeds must stay idempotent, as they always
  had to. The GitHub Actions workflow's `record.sh` step re-runs the core and feature seeds too (it doesn't
  empty the emulators); it re-runs the PR's own once that step is given `PR_NUMBER` and `SCOUT_REUSED`.
- **Dependencies install with their install scripts on npm 12 (sandbox runs, every agent).** npm 12 skips
  every dependency's install scripts unless the repo's `package.json` approves them in `allowScripts`
  (`npm warn install-scripts ... blocked`). A sandbox with npm 12 therefore installed a repo without the
  native builds and binaries those scripts make, which the repo's own CI and Vercel do run; Scout's run on
  such a repo ended right after that install. `install_deps`, which Bolt, Patch, Nova, Radar, Rocket and
  Scout all use, now sets `npm_config_dangerously_allow_all_scripts` for the rest of the run, on npm 12 or
  later, when the repo's `package.json` has no `allowScripts`. That covers the run's later npm and npx
  calls too (`npx firebase-tools`, a fallback Playwright). A repo with its own `allowScripts` list keeps
  it, and older npm is left alone.

## 1.14.4

- **Scout's recorded run starts from the seeded emulators (sandbox runs).** The seeds ran once, before
  Scout's agent, and the recorded run (the verdict) then ran every spec on whatever the agent's own runs
  had left. So a flow that creates something failed only in the recorded run: SmogSupport's impersonate
  flow made an Auth account and passed for the agent, then found that account already there and failed
  on a `toBe`. After the agent and before `record.sh`, Auth and Firestore are emptied through the
  emulators' own endpoints, and the base seed, core and feature seeds, and the PR's seeds run again,
  just as they did before the agent. Runs with no agent are unchanged. If the reset fails, or a seed fails
  while running again, the run warns and goes on as before. The GitHub Actions workflow (`scout-qa.yml`) is unchanged.

## 1.14.3

- **Scout's agent can no longer change the verdict by editing Scout's own pieces (sandbox runs).** A PR
  that moved a step in the UI and corrected its core spec to match failed its two Landing flows, and
  Patch found nothing to fix: Scout's agent had edited the PR's correct `e2e/scout/core/layout.spec.ts`
  back to main's in the working tree, and the recorded run used that edited file. The core specs and
  seeds, the harness (`e2e/scout/_support`), `.github/scout/`, `scripts/scout/` and
  `.github/agents/crew.json` are now copied just before the agent starts and put back before the recorded
  run (`scripts/scout/pieces.sh`); files the agent added among them are taken out, and the log names each
  one. The agent's own flows, kept flows and smoke specs are untouched, a coverage run keeps the core specs
  it adds and its `core-flows.md` column, and a run sent with ADJUSTMENTS keeps its rewrite of the core
  flow it names (the spec holding that flow's test, and its `core/_seed/<slug>.mjs`) but not edits to
  other core specs or the shared base seed. Scout's brief now says not to edit those pieces (with those two exceptions) and to report
  a core spec that looks wrong in `summary.md`. The Actions workflow (`scout-qa.yml`) doesn't restore them
  yet.
- **When Patch has nothing to change, HQ hears why (sandbox runs).** "Patch made no changes" reached HQ
  as a bare failure, so a Patch re-run on a PR that was already right failed the same way each time. The
  failure HQ gets now carries the start of Patch's `summary.md`, and Patch's brief asks it to open that
  summary with one line saying why nothing needed changing and where the failure comes from.

## 1.14.2

- **A point about a file Patch may not change no longer holds a review open.** On a PR whose QA rounds
  each added a lesson, `LESSONS.md` ended up with four entries for the same PR. Iris asked for them to
  be folded into one, Patch's brief forbade any edit to `LESSONS.md`, so every Patch round changed
  nothing and the review never cleared. Iris now raises a point about existing content in `LESSONS.md`,
  `risk-map.json`, workflows or notes files (content the PR doesn't itself change) once as a note for a
  person in her summary, and approves if the rest is fine. Problems a PR writes into those files, such
  as a token leak in a workflow, still count as normal findings. Patch may now edit, merge or remove the `LESSONS.md` entries the same PR added (every other
  entry stays as it is), so Iris may ask him once to fold repeated ones. On a later round he edits his
  own earlier entry instead of writing a new lesson that repeats or corrects it.

## 1.14.1

- **Scout's restore of a PR's own Scout files is reliable, logged, and checked again before the recorded
  run (sandbox runs).** A PR that corrected `e2e/scout/core/new-mission.spec.ts` still had main's old copy
  run against it, and Patch found nothing to fix. The list of files the PR changes is now read once into
  a file, with errors shown and only GitHub's status lines kept, so a failed lookup warns instead of
  passing as "nothing changed". The log says `Using this PR's <file>` for each one, or `This PR changes no
  Scout files`. Just before `record.sh`, after Scout's agent (which has a shell) is done, each of those
  files is compared with the PR's commit and put back if it changed (logged). A renamed core spec's old
  name, which is main's copy, is left out too. PRs that change no Scout files still get main's copies,
  and files a PR removes stay removed.
- **Two more answers from `diagnose`: `wait` and `moot`.** A stage-3 mission started before stage 1 had
  merged: Bolt rightly stopped, and the only readings on offer were a fix to HQ or a person, so Shep
  opened fix missions for a mission that only had to wait. `wait` names the pull request it builds on
  (`waitsOn`), and HQ holds the mission until that lands. An auto-fix mission for an error whose cause
  was already fixed had nothing to change and waited for a person to say so: `moot` says nothing is
  left to do, with what shows it, and HQ closes a mission that has no pull request. Needs an HQ that
  knows both; an older one refuses the reading and goes by the error text.

## 1.14.0

- **A PR's own corrections to Scout's pieces are tested (sandbox runs).** Scout lays main's
  `crew.json`, Scout config, seed scripts and core specs over the PR before it runs, so branches
  opened before those existed still have them. That also overwrote what the PR itself corrected: a
  mission that moved a UI and fixed the core spec driving it had main's old spec run against the new
  UI, and failed run after run with nothing Patch could push. The files a PR changes under
  `.github/agents/crew.json`, `.github/scout/`, `scripts/scout/` and `e2e/scout/core/` now come back
  from the PR after main's are laid over; every other core spec is still main's. This gives up the rule
  that a PR can never change what a core spec checks. What covers it instead: Agent HQ flags every
  existing test the crew changed and holds the PR until a person looks, and Iris reviews the spec like
  any code. The GitHub Actions workflow (`scout-qa.yml`) is unchanged and still takes core specs from
  main.
- **A repo with no app** (`"scout": { "app": false }` in `crew.json`). Scout has nothing to open, so it
  runs `commands.test` and sends that to HQ as its one flow. The setup check skips Scout's pieces and
  the probe for such a repo.
- **The crew runs on itself.** This repo now has its own `.github/agents/crew.json` (no app; the tests
  are a syntax check of the shell scripts and `node --test`), so Agent HQ can send Bolt, Iris, Patch and
  Scout here when Shep traces a failure to the crew. It runs in HQ's sandboxes: move the repo there
  under Setup, Runners.

## 1.13.2

- **Bolt can fix the repo's own crew config when that is the mission.** Shep diagnosed a Scout failure
  as a page missing from `scout.warm` in `.github/agents/crew.json` and started a mission to add it.
  Bolt's brief said never to touch `.github/`, so Bolt confirmed the diagnosis, wrote "blocked" and
  changed nothing: no fix for a cause in `crew.json` or `.github/scout/` could ever be made by the
  crew. Bolt may now change those two when the task itself names the change, and Patch may take such a
  pull request further. Workflows, `risk-map.json`, `LESSONS.md` and the notes files stay off limits.

## 1.13.1

- **A review that waits on the pull request's description no longer needs a person.** Iris can ask for
  something the description has to say (which core flows are expected to fail until merge). Patch
  changes code, never a description, so three rounds went by and Radar's reading of the stuck mission
  was `person`: correct that no agent could make the edit, and the mission stopped. `diagnose` has a
  new answer, `pr`, with the text to add in `body`; Agent HQ adds it to the description itself and
  sends Iris back. The brief also treats `person` as the last resort: before giving it, Radar asks
  whether anyone in the crew or HQ could make the change. Needs an HQ that knows `pr`; an older one
  refuses the reading and goes by the error text.

## 1.13.0

- **Radar finds the root cause of any failure on a mission** (mode `diagnose`). Until now it read one
  kind of failure: a smoke test's run that broke before testing. It now reads whatever stopped a
  mission: a run that broke, an agent that failed at its work, Scout's failing flows, a red check, fix
  rounds that didn't clear it. Two new answers say the cause is on the mission's own pull request:
  `code` (the change is wrong) and `test` (the test is wrong, not the change). With a pull request,
  Radar reads that branch, and checks whether the same run would fail without the change before it
  blames it. HQ also sends the fixes Shep already has under way (`known`, as `radar-out/known.txt`),
  and Radar names the one that covers the same cause (`sameAs`) so a second mission failing for it
  waits on that fix instead of getting its own. The diagnosis is stamped with the brief that wrote it
  (`brief: 2`); HQ acts on a mission's failure only from this one. Agent HQ's Shep asks for a reading
  on every mission that fails and acts on the answer
  ([reference](docs/reference.md#diagnosing-a-failure)). A repo's caller workflows need no change.

## 1.12.5

- **A crew-config problem is named on the mission.** A sandbox run that failed because
  `.github/agents/crew.json` was missing, lacked a required key, or a brief used a key it doesn't
  define went to HQ as "The X run failed in the sandbox. See <url>", so finding the cause meant reading
  the log. `crew_render` (`scripts/run/common.sh`) now reports the `[CrewSetup]` line `render.mjs`
  printed as the reason for the failure. The line still reaches the run's log. A `crew.json` that isn't
  valid JSON still gets the generic message.

## 1.12.4

- **An app that stops answering is a broken run, not a failed flow.** `next dev` can go down in the
  middle of a Scout run (it restarts itself when memory runs short, and Scout's agent has a shell). The
  flows that ran while it was down failed on their first page with `net::ERR_CONNECTION_REFUSED`, and
  went to HQ as failed flows: a smoke test showed "Failed", and Bolt was sent to fix a bug that wasn't
  in the app. The recorded run (`scripts/scout/record.sh`, used by the workflow and the sandbox script)
  now checks the app answers first and starts it again when it doesn't (`scripts/scout/start-app.sh`,
  split out of `start-env.sh`), with the end of `next-dev.log` in the run's log so the reason is on
  record. Flows that still failed only because the app wasn't answering are run once more. If it
  happens twice, HQ is told the run broke, with the reason, instead of being sent failed flows; the
  PR comment says the same. Scout's brief tells it to restart the app the same way and never to report
  a dead app as a bug.

## 1.12.3

- **A saved smoke test is the same test on every run, in a sandbox too.** On GitHub Actions the spec
  Scout wrote for a smoke test came back as an artifact on its next run. A sandbox has no artifacts, so
  Scout wrote the test again from the steps each time, and two runs of the same commit could disagree
  (the same test passing, then failing, then passing on an unchanged main). The run now sends the
  smoke spec and its seeds to HQ with the evidence, and the next run of that test starts from them
  (`hq.mjs specs-pull` with `SCENARIO_ID`). HQ keeps the spec of the last run that passed, and drops it
  when the test's steps are edited. Needs an HQ that keeps them; an older HQ answers "none" and the run
  goes on as before.
- **Scout says why when it writes no flow for a PR.** Its notes carry a `No browser flow:` line with the
  reason and what it checked instead. HQ now reads such a run from the committed flows (passed, marked
  as "committed flows only"; a failing one is a failure) instead of as a broken run.

## 1.12.2

- **A PR that changes a core flow is tested by that flow.** Scout's report sorted flows by folder alone,
  so a pull request that repairs or edits a committed spec under `core/` and passes it was reported as
  "No flows specific to this PR were tested", which HQ reads as a run that didn't test the PR. A core
  spec the PR itself adds or edits now counts as a test of the PR (shown as "core, changed in this PR"),
  in the PR comment and in what HQ is sent (`inPr` on the flow; an older HQ ignores it and goes by the
  comment).

## 1.12.1

- **The run's log says what the app asked each fake.** At the end of a Scout run, one line per fake
  service: the routes the app called, how often, and the statuses it got, with a warning for calls that
  had no route. A fake the app never called gets a warning naming the variables that point at it: the
  fake being up says nothing about whether the flow reached it. Scout is told to check the same thing
  before it calls a flow failed, and to seed what the app checks before it makes the call.

## 1.12.0

- **Radar diagnoses a broken run** (mode `diagnose`). Given the end of a failed run's log, Radar reads it
  against the crew's scripts and the repo's config and says where the cause is (`repo`, `crew`, `hq`,
  `person` or `retry`) and what to change, as `radar-out/diagnosis.json`, sent with
  `hq.mjs diagnosis-post`. Agent HQ's Shep asks for it when a smoke test's run breaks before testing,
  opens the fix where the cause is, and runs the test again with the fix applied
  ([reference](docs/reference.md#diagnosing-a-broken-run)). Needs an HQ with run repair; nothing else
  changes for a repo.

## 1.11.4

- **Scout in a sandbox: a repo's Playwright older than the runner's OS.** A Playwright release has
  browsers only for the systems of its day, so a repo pinned to an older one failed every Scout run
  with "Playwright does not support chromium on ..." once the sandbox image moved to a newer OS. When
  the repo's Playwright can't install Chromium, the run now takes the current Playwright (in
  `node_modules` only, for that run) and says so in the log. Bumping `@playwright/test` in the repo
  removes the warning.

## 1.11.3

- **A fake's variables reach the app.** `start-env.sh` wrote the first fake's variable onto the end of the
  repo's last `scout.env` line (no line break between them), so that variable was never set and the
  repo's last one carried it as part of its value. Affected every repo with a fake and a `scout.env`.

## 1.11.2

- **No Node version of the crew's own.** A repo that names none (`.nvmrc`, `crew.json` `node`) used to get
  22; it now gets the current LTS on GitHub Actions and its runner's Node elsewhere. Off Actions, a full
  version (`22.11.0`) is fetched exactly, a major gets its latest release, `NODE_DIST_URL` (or
  `NVM_NODEJS_ORG_MIRROR`) names a mirror, and a platform nodejs.org has no working build for keeps its
  own Node with a warning instead of failing the run.

## 1.11.1

- **Sandbox runs use the repo's Node** (`.nvmrc`, else `crew.json` `node`), as `setup-node` does for a
  workflow. The sandbox image carries one Node (24 today), and its npm refused a lockfile written under
  Node 22: `npm ci` ended every Bolt run on such a repo in seconds. `crew_render` now fetches the repo's
  major from nodejs.org when the runner's differs (checksum verified, kept under `~/.cache/hq-node`) and
  puts it first on `PATH` for the rest of the run.

## 1.11.0

- **Fake services for Scout.** A flow that depends on a third party (Nylas, Stripe, Twilio) can be tested
  without a key: a fake is one JSON definition of the routes it answers, the variables that point the app
  at it, the real hosts it replaces and the webhooks it sends, and `scripts/scout/fakes.mjs` runs them all
  on local ports. Definitions come from Agent HQ's Fakes page (`hq.mjs fakes-pull`) and from the repo's
  `.github/scout/fakes/<name>.json`, which wins by name. `start-env.sh` starts them, sets their variables
  and blocks their real hosts. The format is in `scout/FAKES.md`.
- **Radar drafts a fake from the code** (mode `fake`, started from HQ's Fakes page): the calls the app
  makes, where its address comes from, the webhooks and redirects that come back, and the changes the app
  needs first. Needs an HQ with the Fakes page.

## 1.10.0

- **The crew runs without Agent HQ.** With no `AGENT_HQ_URL` variable, Iris, Scout, Radar's labels and the
  production probe run from the repo's own events and report on the PR and the run. A run that belongs to
  an HQ mission fails early and says what to set.
- **Nova, Bolt, Iris and Patch run on your machine, without Agent HQ.** A Claude Code skill
  (`templates/local/`, installed by `SETUP.md` as `.claude/skills/crew/`): type `/crew` and what to build.
  Nova's mock opens in your browser, you approve it or give notes, Bolt builds it on a new branch, Iris
  reviews, Patch fixes, and it ends with a pull request for a person to land. The skill fetches the briefs
  at `v1` into `.crew/` and renders them with the repo's `crew.json`, so the agents behave as they do on
  GitHub; the briefs and the HQ-driven runs are unchanged. Scout and Rocket are not part of it.
  `scripts/setup/check.mjs` checks the installed skill.
- **Setup asks where the agents run.** `SETUP.md` starts with the choice between GitHub Actions, Vercel
  sandboxes started by an Agent HQ, and your own machine (the `/crew` skill only), and has the steps for
  each. `scripts/setup/check.mjs --sandbox` and `--local` check those setups: no caller workflows, no
  Claude secret and no `AGENT_HQ_URL` are expected there, and `--local` requires the skill.
- **`AGENT_HQ_URL` no longer has a default.** A repo that reports to an HQ must set
  the variable (repo or organization): `gh variable set AGENT_HQ_URL --body https://your-hq.example`.
- The HQ App's name and commit identity are variables (`AGENT_HQ_BOT`, `AGENT_HQ_BOT_EMAIL`); the defaults
  are unchanged.
- `templates/`: starter callers (secrets passed by name), `crew.json`, risk map, notes, and Scout's seed,
  harness, smoke spec and probe.
- `SETUP.md`: install the crew in a repo step by step, by hand or by pointing Claude Code at it, and
  `scripts/setup/check.mjs` to check a repo before its first run.
- The README is now the short version; the full description moved to `docs/reference.md`.
- The briefs say "the owner" where they named a person.
- MIT license.

## 1.9.1

- Releases are cut by a `VERSION` bump: the release workflow tags the version and moves `v1`.
