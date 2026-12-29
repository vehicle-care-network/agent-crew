- **Scout's recorded run gives a flow that only timed out a second try.** `next dev` compiles a page on
  its first visit, and a signed-in page can't be warmed before the flows (`warm` is curled signed out,
  and an app that guards its pages redirects that to sign-in before anything compiles), so the first
  flow to open a section could spend its whole 15 s check on the compile and be reported failed: a PR
  whose flows had all passed came back red, and Patch was sent to fix code that was right. `record.sh`
  now runs a failed flow once more (`--retries=1`). It counts as passed only when every failed attempt
  merely ran out of time (a `toBeVisible`, `toBeAttached`, `toBeInViewport` or `toHaveURL` check, an
  action or `waitFor…` that timed out, or the test's timeout), and the comment says "passed on retry"
  with what the first run hit. A flow that failed on a wrong value, count or text is reported failed
  from that attempt even if its retry passed. A `test.fail()` flow follows the same rule with "failed as
  declared" in place of "passed": a timeout and then the declared failure passes on retry, and a pass on
  either attempt is still reported as "Marked test.fail() but passed". Scout's agent still runs the specs with no retry.
- **Patch can ask for a fresh verdict on a flow that only timed out.** A red flow whose error is a
  timed-out wait, that passes on the PR's unchanged code in at least 3 local runs (one on a freshly
  started `next dev`) and waits for what the code renders, now gets `agent-out/rerun.json` with a `why`
  naming the timeout, the step and the passing runs, so HQ re-runs Scout instead of the round ending in
  "Patch made no changes". Wrong values, wrong counts and failures that came back locally stay code or
  flow fixes.
