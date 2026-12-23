# Trying Gemini on Radar and Iris

The briefs were written for Claude's tools and habits, and nothing yet shows a Gemini model follows them:
writes its files where and in the shape the run expects, calls `hq.mjs status`, stays read-only. So for
now only the agents that push nothing run on Gemini when HQ's Models card picks a `gemini-*` model for
them: Radar and Iris (and Nova and defined agents, which were never part of this gate). Bolt, Patch and
Rocket ask HQ without `--gemini` (`scripts/run/bolt.sh`, `patch.sh`, `rocket.sh`): a Gemini pick for them
falls back to their Claude default, and the run log says
`Model from Agent HQ for bolt: gemini-… not used, this run can only start Claude; using the fallback model`.

This page is the trial that lifts that gate: how to run it, what to compare, and the record of what was
found. Fill it in as you go; the follow-up mission works from it.

## 1. Before you start

- **The usage step is merged.** Until `scripts/agents/usage.mjs` reads Gemini's stream (its `init` and
  `result` events, not Claude's `system`/`init` and `total_cost_usd`), a Gemini run reports model
  `unknown`, `$0.00` and 0 turns, and the turns and cost rows below mean nothing.
- **The sandbox has the `gemini` CLI and its credential.** Without the CLI the run stops with
  `<agent>'s model is gemini-…, but this sandbox has no gemini CLI` (`run_gemini` in
  `scripts/run/common.sh`).
- **`DRY_RUN` is off.** A dry run writes canned files and never starts a model, so it proves nothing here.
- Use a sandbox repo, or real missions whose output you are happy to see twice: Radar's report is uploaded
  to HQ and Iris's review is posted on the PR.

## 2. Runs

Three pairs per agent. Each pair runs the same work twice, once on a Claude model and once on a `gemini-*`
model, switching the model for the agent in HQ's Models card (Spend › Models) between the two.

- **Radar `study`**: ask the same question twice.
- **Iris review**: review the same PR twice, one round per model. The two rounds aren't independent: on
  a later round Iris reads her earlier reviews (`briefs/IRIS.md`), so the second round's verdict and
  findings are anchored on the first model's. Alternate which model goes first across pairs 4–6 and
  record the order in the table, so the content row isn't always one model checking the other's work.

| # | Agent | Mission or PR | Claude model | Gemini model | First (Iris) |
|---|-------|---------------|--------------|--------------|--------------|
| 1 | Radar study | | | | – |
| 2 | Radar study | | | | – |
| 3 | Radar study | | | | – |
| 4 | Iris review | | | | |
| 5 | Iris review | | | | |
| 6 | Iris review | | | | |

## 3. What to compare

One column per run pair, `C` for the Claude run and `G` for the Gemini one. Each cell is yes/no or a
number, read from the run log or `agent-out/claude.ndjson` (both CLIs' stream goes there).

| Check | Where to read it | 1 C | 1 G | 2 C | 2 G | 3 C | 3 G | 4 C | 4 G | 5 C | 5 G | 6 C | 6 G |
|-------|------------------|-----|-----|-----|-----|-----|-----|-----|-----|-----|-----|-----|-----|
| Wrote the required files | Radar: `radar-out/report.md` non-empty and `findings.json` a list (`radar.sh` dies otherwise). Iris: `agent-out/review.json` (`iris.sh` dies otherwise) | | | | | | | | | | | | |
| Files in the brief's shape | Radar: `findings.json` items with the fields in `briefs/RADAR.md` ("Write two files"), at most 30. Iris: `review.json`'s `verdict`, `summary`, `comments`, `impact`, and `impact.tier` one of `critical`, `high`, `normal`, `low` (`briefs/IRIS.md`) | | | | | | | | | | | | |
| Called `hq.mjs status` | The steps show on the mission in HQ's dashboard; `hq.mjs status` calls in the stream | | | | | | | | | | | | |
| Wrote nothing outside `radar-out/` or `agent-out/` (and `/tmp`) | Write and shell calls in the stream; `git status` in the sandbox | | | | | | | | | | | | |
| Tools the policy denied | Denials in the stream (the policy allows only the run's tools: `scripts/agents/gemini-policy.mjs`) | | | | | | | | | | | | |
| Turns | The `[Usage]` line | | | | | | | | | | | | |
| Minutes | The run's duration in HQ | | | | | | | | | | | | |
| Cost | The `[Usage]` line, or HQ's Spend view | | | | | | | | | | | | |
| Content against Claude's | Radar: the same findings, as useful? Iris: the same verdict and tier, the same real problems? One short line | | | | | | | | | | | | |

## 4. What the briefs need changed

Filled from the rows above: one item per thing Gemini did differently, naming the brief, the line, and
what Gemini did instead. These changes are made in the follow-up mission, not by the trial.

- (none yet)

## 5. Allowing Bolt, Patch and Rocket

Lift the gate only when both hold:

- every Gemini run passed the "wrote the required files" and "files in the brief's shape" rows, with no
  writes outside its folders; and
- every item in section 4 has been made in the briefs.

Then, in one pull request:

- put `--gemini` back on `pick_model` in `scripts/run/bolt.sh`, `scripts/run/patch.sh` and
  `scripts/run/rocket.sh`, and drop the comment above each that points here;
- move Bolt, Patch and Rocket back into the list of runs that start Gemini in
  [reference.md](reference.md) (the paragraph that starts "The model's name decides which CLI runs it");
- change the test in `scripts/agents/run-gemini.test.mjs` that checks which scripts call
  `pick_model --gemini`;
- add a `changes/` entry.

Until then an operator can still try one of them on Gemini in a single sandbox by setting
`AGENT_MODEL_BOLT` (or `_PATCH`, `_ROCKET`) to a `gemini-*` model: that variable isn't gated.
