bump: minor

- **Radar's triage says which steps before the build to skip.** `radar-out/impact.json` takes a `skip`
  list beside the tier: `design` (Nova's mock) and any `before-build` agent by name (`atlas`, `penny`),
  each with a one-line reason, and `scripts/run/radar.sh` sends it on the `impact` report. Agent HQ now
  waits for the triage before it starts Nova or a defined agent, so a step Radar lists never runs and Bolt
  starts sooner. Before, every mission passed all of them, and on a small fix each started a run only to
  say "nothing to design here" or "nothing for Atlas to do here". The brief tells Radar to list a step
  only when the task clearly gives it nothing to do, and never one whose definition has `canSkip: false`;
  HQ acts on the list for low and normal work only. An HQ that doesn't know the field ignores it.
