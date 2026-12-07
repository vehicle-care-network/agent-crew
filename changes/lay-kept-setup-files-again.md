- **A repo whose settings Agent HQ keeps no longer loses them in the middle of a run.** HQ can keep a
  sandbox repo's `crew.json`, risk map and notes itself and lay them into each run's checkout, out of
  git's sight. A branch opened before those files left the repo still tracks them, so when a run checked
  it out and merged the default branch into it (Patch, on a branch that is behind), git removed them and
  the run stopped with `[CrewSetup]`. The sandbox now leaves the command that lays them in (`HQ_KEPT_LAY`),
  and `crew_render` runs it before it reads the config: after every agent's checkouts and merges, and it
  writes only what the checkout lacks. Without that variable (GitHub Actions, an older HQ) nothing changes.
