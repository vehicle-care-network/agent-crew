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
