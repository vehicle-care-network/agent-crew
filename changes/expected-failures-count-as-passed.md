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
