bump: minor

- **Scout corrects an existing flow when the change is the intended one, instead of failing the PR for
  it.** A mission that changes behaviour on purpose makes a core or kept flow that asserts the old
  behaviour fail. That read as a QA failure: Patch was sent to "fix" code that was right, and on a
  release branch, where the regression has no agent, one outdated flow failed the whole release. Now, on
  a full PR run in a sandbox, when such a flow fails in the recorded run, Scout's agent is run once more
  for just those flows and decides each from the PR's task, its test plan, the mission's Intended changes
  (`intended_changes`, which HQ already sent and the crew never read) and the diff: `intended` (it
  rewrites the spec to assert the new behaviour and the flows are recorded again), `regression`, or
  `cant-tell` with exactly what it could not decide. The last two stay failed. See "Existing flows and
  intended changes" in `scout/PROMPT.md` and `docs/reference.md`.
- **A person can say it: `intended`.** HQ's "This is intended" on a failed flow sends `only` with
  `intended` (JSON: the flow, who said so, their note). Scout corrects that flow, core flows included, and
  re-runs it. HQ sends the same for a release's regression when a mission aboard already corrected the
  flow, which is the one case a release run has an agent.
- **A correction is checked, never taken on trust** (`scripts/scout/corrections.mjs`). The corrected spec
  is compared with the copy the run started from: deleted, its test renamed away, a test skipped, `.only`
  added, a check turned into `expect.soft`, or fewer tests or checks than before, and it is put back as it
  was, its flow fails as before and the report says why it was refused. A kept flow the agent edits
  without declaring a correction is put back too: before, Scout could "update" a kept flow in its working
  tree, pass the PR, and leave the committed flow to fail the release.
- **Corrections reach HQ as data.** The evidence manifest has `corrections` (`flow`, `path`, `decision`,
  `was`, `now`, `why`, `by`, `refused`, `passed`) and the corrected spec sources among `specs`; HQ commits
  them to the branch. The PR comment lists them. An HQ that doesn't know the field ignores it.
- **A release's regression runs the release's own corrected core specs.** Main's copies of the core
  specs, the seed and the crew config were laid over the release branch, so a core flow one of its PRs
  had corrected (and passed with on that PR) failed on the release every time. The files the release
  changes among those pieces now come from the release, as a PR's already did on its own run.
- **Iris checks every existing test a PR changes** (`briefs/IRIS.md`, "Tests the PR changes"). A change
  that weakens, skips or removes coverage to get a pass is a request for changes naming the file. A
  legitimate correction gets a line in her summary, `Test corrected: <path> — <why>`, the same line Bolt
  and Patch write, which HQ reads as the reason when the author gave none.
