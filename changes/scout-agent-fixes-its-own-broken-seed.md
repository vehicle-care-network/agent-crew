- **A broken seed of Scout's own no longer ends its run before the agent can fix it.** On a re-run, the
  seeds that came back with the previous run's specs (`e2e/scout/_seed/pr-<n>-*`) run before Scout's
  agent starts, and one that crashed (an empty document id, from a value only that earlier session had)
  made `seed.sh` exit 1, so the run stopped before the agent, which is the one told to check and rewrite
  those seeds. Before the agent, a failing seed under `e2e/scout/_seed/` is now written to
  `scout-out/seed-failures.txt`, which the prompt names (`SEEDS THAT FAILED`), and the agent fixes it
  first. A failing core or features seed still ends the run, and the recorded run seeds as before. The
  sandbox run (`scripts/run/scout.sh`) only: `scout-qa.yml` seeds in its own steps.
