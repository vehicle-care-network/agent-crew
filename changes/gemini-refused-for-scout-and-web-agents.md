- **Scout and defined agents on the web refuse a Gemini model, and say why.** Scout's run needs the
  Playwright MCP server, which only a Claude flag can give, and a web run takes away Bash, sub-agents and
  MCP servers with Claude flags. Before, a `gemini-*` set for Scout in `AGENT_MODEL_SCOUT` or a models table
  reached Claude and failed with no clear reason, and a web agent on Gemini ran with those flags left out
  and only Gemini's policy file to limit it. Now `run_agent` stops the run first, names the model, and
  says where to choose a Claude one. Scout now starts its agent through `run_agent`, like every other run
  script.
