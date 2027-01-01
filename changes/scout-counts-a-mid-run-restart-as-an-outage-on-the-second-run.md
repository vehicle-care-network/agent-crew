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
