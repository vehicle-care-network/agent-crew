- **Scout's agent fixes a spec of its own that doesn't load, before the recorded run.** A spec the agent
  wrote with an apostrophe inside a single-quoted test title (`test('a member can't see …')`) couldn't be
  parsed, so Playwright loaded no flows, the recorded run left no results, and `record.sh` rightly treats
  a load error as final. After the agent, `scripts/run/scout.sh` now lists the specs the way the recorded
  run will (`npx playwright test --list`, same config, grep and `.env.local`, results left alone). When one
  doesn't load, the agent is asked once, in a short call naming the file, line and Playwright's message,
  to fix only that spec's syntax; if it still doesn't load, the recorded run reports the loader's message
  as before. Runs whose specs load make no extra call, and the DRY_RUN path is unchanged. Scout's prompt
  also asks the agent to run `--list` before finishing and to write titles with apostrophes in double
  quotes or template literals.
