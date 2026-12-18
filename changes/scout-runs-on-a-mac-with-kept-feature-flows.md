- **Scout's run no longer ends without a word on a Mac when the repo has kept feature flows.** `scout.sh`
  laid main's `e2e/scout/features` under the commit being tested with `cp -Rn`. On Linux that skips the
  files already there and exits 0; on macOS it skips them, prints nothing and exits 1, so under `set -e`
  the run stopped right after its "Mode …" line and HQ heard only that Scout broke. Every Scout run of an
  Agent HQ on a Mac hit this once the repo's main had one feature flow. The PR's flows are now laid over
  main's and the set is copied back with plain `cp -R`, which behaves the same on both. What Scout tests is
  unchanged: main's flows fill in what the PR lacks, and the PR's own copies win.
