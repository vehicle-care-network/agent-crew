- **A PR seed can no longer shrink the shared settings docs.** On agent-hq a reused seed for #396 set
  `settings/repos` to one repo, so the Projects strip showed no tiles and core People failed on a PR that
  never touched repos. `scripts/scout/seed.sh` now snapshots the `settings` collection after the committed
  seeds and, after each PR seed, puts back any array entry or document it dropped (`scripts/scout/shared-docs.mjs`),
  with a `[Scout] PR seed <file> changed settings/<doc>` warning naming the seed. Scout's prompt also asks it
  to re-read reused seeds against the lessons and rewrite any that set a shared settings doc instead of
  adding with `FieldValue.arrayUnion`.
