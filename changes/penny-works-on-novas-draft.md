bump: minor

- **Penny works on Nova's draft, and asks nothing.** On a mission that starts with a design, Penny used to
  take her turn after the mock was approved, and came back to the owner with questions. A defined agent can
  now say `"draft": true` (`agents/README.md`, `agents/DRAFT.md`), and Penny does: in a sandbox, Nova's run
  hands her the mock before the owner sees it. She puts her words into it and marks the ones with real
  alternatives (`data-choice`, listed in `agent-out/choices.json`, checked by `scripts/agents/choices.mjs`),
  so the owner opens one draft with the design and the copy and picks between her alternatives in Agent
  HQ's mock viewer. Her deck goes to Bolt with those picks, and she doesn't run again before the build.
  When her pass can't be used, the owner gets Nova's mock as she drew it and Penny takes her usual turn.
  It needs an Agent HQ that sends `draft_agent` to Nova; with an older one nothing changes.
