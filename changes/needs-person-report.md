bump: minor

- **Bolt and Patch hand a person's step to the person.** When a task waits on something an agent may not do
  (a setting in a console, a secret, a database index, a DNS record, access, a decision), the agent now
  writes `agent-out/needs-person.json` (kind, title, detail, the exact command, where) instead of
  `blocked.md`. `scripts/run/common.sh` (`needs_person`) and the Bolt and Patch workflows send it to
  Agent HQ as a `needsPerson` report (`scripts/agents/needs-person.mjs`), and nothing is committed or
  pushed. HQ puts it in front of a person at once with the command to copy, and spends no retry, root-cause
  reading or repair on it. Before, the run counted as a failure: it was retried, read and sometimes
  sent to repair before anyone was asked. An HQ that doesn't take the report yet gets the same step as a
  blocked note, as before.
- **A cause outside the code closes the mission.** Asked to fix an error whose cause is outside the repo
  (a provider's outage, one failed call that recovered), Bolt writes the same file with `"kind":
  "outside"`; with `"action": false` HQ closes the mission with the finding instead of leaving it stuck.
