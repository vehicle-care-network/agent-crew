- **Gemini runs only on Radar and Iris until it has been tried there.** A `gemini-*` model picked in HQ
  for Bolt, Patch or Rocket, the agents that push code, now runs their Claude default instead, with a log
  line that names the model it left out, as Scout's run already does. Nothing yet shows Gemini follows
  the briefs (writes its files in their shape, calls `hq.mjs status`, stays in its folders), so
  `docs/gemini-trial.md` says how to run Radar and Iris side by side with Claude on real missions, what to
  compare, and when to lift the gate. `AGENT_MODEL_<AGENT>` set to a `gemini-*` model still starts Gemini.
