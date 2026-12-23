- **A helper Scout's agent writes for its own specs no longer leaves the recorded run with no results.**
  The agent put a helper its PR specs import in `e2e/scout/_support/pr733-claims.ts`; the restore after the
  agent (`scripts/scout/pieces.sh`) takes out every file added to the harness, so both specs failed to load
  (`Cannot find module './_support/pr733-claims'`) and the run had nothing to report. A new file at the top
  of `e2e/scout/_support/` named after the PR (`pr-<n>-*` or `pr<n>-*`, not a spec) now stays; edits to the
  laid-out harness and any other added file still go back. The prompt now says that anything else added
  there is deleted, and that a shared helper goes inline or in `e2e/scout/pr-<PR_NUMBER>-support.ts`.
  That helper now also goes to HQ with the PR's specs (`scripts/scout/pr-specs.mjs`, used by
  `upload-evidence.mjs`), so a later run that reuses those specs, or re-runs them as they are, pulls it
  back with them instead of failing to load the same way.
