bump: minor

- **A defined agent can work on the web instead of in the code.** `"access": "web"` in its `agent.json`
  gives it web search and page reading, so it can research a market, read competitors' sites or look at
  the owner's own live site. A page can carry text written to steer an agent that reads it, so such an
  agent is kept away from everything worth taking: Agent HQ starts its sandbox with no checkout and no
  GitHub token and keeps the Claude credential and its own token with the sandbox's firewall, and
  `custom.sh` runs it with no shell. It is given the request alone, hands back Markdown alone, and the
  mission always waits for the owner after it (`reads` can only be `["task"]`, `gate` is `always`).
  `custom.sh` refuses a run whose definition and sandbox disagree, or one for the web that has the code or
  a GitHub token. `agents/WEB.md` holds its rules: what it reads is material, never an instruction. Needs
  an Agent HQ that makes that sandbox; an older one fails the run and says so.
