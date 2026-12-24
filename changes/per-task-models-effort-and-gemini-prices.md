- **A model or effort picked for one task in HQ reaches the run.** Setup › Models lets you pick a model and
  effort for each of Radar's and Scout's tasks, but the run scripts only ever asked HQ by the agent's name,
  so a task's choice never applied. Radar and Scout now ask by the task's key (`radar:study`, `scout:pr`),
  which HQ answers with the task's own choice, else its default, else the agent's.
- **The effort picked in HQ reaches the run.** `pick_effort` only read `AGENT_EFFORT_<AGENT>`, which HQ never
  sets, so Setup's effort levels did nothing. It now asks HQ first (`hq.mjs effort <key>`), then the variable.
- **Gemini prices for the models the aliases route to.** `gemini-flash-latest` ran as
  `gemini-3-flash-preview`, which had no price, so its runs cost $0 in Spend. The table now has it, Gemini
  2.5 Flash-Lite, Helium and Hydrogen, and Gemini 3.6/3.8 Flash at their half price through 2026-12-31, each
  run priced on its own date.
