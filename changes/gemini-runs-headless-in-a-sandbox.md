- **Gemini runs start in a sandbox again.** Every run on a `gemini-*` model stopped before its first turn:
  Gemini CLI 0.74 won't run headless in a folder it hasn't been told to trust, and it skips a system
  settings file that root doesn't own, so the turn cap was lost too. `run_gemini` now tells Gemini to trust
  the checkout (`GEMINI_CLI_TRUST_WORKSPACE=true`) and puts the turn cap in the user settings of a home of
  the run's own (`GEMINI_CLI_HOME`). As a trusted folder's own `.gemini/settings.json` ranks above those
  settings and can start MCP servers, a run on a checkout with a `.gemini` folder stops before Gemini starts
  and says why; an agent going over Nova's draft is left out instead, and Nova's run goes on.
