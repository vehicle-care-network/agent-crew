- **Scout's recorded run gives its specs the app's emulator environment.** `record.sh` started Playwright
  with only the caller's environment, so a spec that imported the repo's `scripts/scout/fixtures.mjs` to
  read what its flow wrote hit that helper's guard ("Refusing to seed", no emulator hosts or demo project
  id) and the run left no results, while the same seed ran fine under `node --env-file=.env.local`. The
  flows now run with Scout's own `.env.local` loaded (dummy values only, and only when Scout wrote it),
  `SCOUT_BASE_URL` unchanged, and the prompt says a spec may import the fixtures to read its flow's data.
