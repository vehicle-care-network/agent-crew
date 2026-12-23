- **Gemini runs start in a sandbox.** The first live run on Gemini stopped before its first turn: Gemini CLI
  won't run headless in a folder it hasn't been told to trust, and it skips a system settings file root
  doesn't own, so the turn cap never applied. `run_gemini` now trusts the checkout
  (`GEMINI_CLI_TRUST_WORKSPACE=true`) and puts the turn cap in the user settings of a home of the run's own
  (`GEMINI_CLI_HOME`). A trusted folder would also load the branch's own `.gemini/` (settings over the
  cap, MCP servers, hooks) and `.env`, so a checkout with a `.gemini/` doesn't run on Gemini, with a reason
  that says so, and `advanced.ignoreLocalEnv` keeps the checkout's `.env` out.
