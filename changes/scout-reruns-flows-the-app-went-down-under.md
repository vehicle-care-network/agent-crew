- **Scout's recorded run no longer reports flows that failed because the app went down mid-flow.** A flow
  whose first page was refused was already run again, but when `next dev` restarted after the page had
  loaded, the flow's requests were refused and its check timed out, and that was reported as a failed flow
  (two unrelated flows failed this way on one run). `record.sh` now also counts a failed flow whose
  `scout-console` shows the app's requests refused or dropped (`net::ERR_CONNECTION_REFUSED` and the like,
  or a failed fetch to the app's own address or a path on it), and runs the flows once more, after seeding
  again, so a flow cut off by the same restart gets its second run too. Only the first run is read this
  way: a flow that fails again on an app that is up is reported as failed.
