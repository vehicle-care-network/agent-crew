bump: minor

- **A Gemini model chosen in Agent HQ now runs on Gemini.** The model's name picks the CLI: on HQ's
  sandbox runs (Bolt, Iris, Nova, Patch, Radar, Rocket and defined agents) a `gemini-*` model starts
  `gemini -p` with its policy file, and any other starts `claude -p` (`run_agent` in
  `scripts/run/common.sh`). Before, `hq.mjs model` dropped every choice that wasn't `claude-*`, so a Gemini
  pick silently ran on the Claude default. Scout and the GitHub Actions workflows still start only Claude:
  they leave a Gemini choice out, now with a log line that names it, and use their fallback model. A run
  whose sandbox has no `gemini` CLI stops with that reason.
