- **Spend reads a Gemini run.** `usage.mjs` only knew Claude's stream, so a run on a `gemini-*` model
  reported no usage to Agent HQ (Gemini's stream has no Claude init or result message). It now tells the
  two apart by the stream's first event and reads Gemini's model, turns, duration, tokens and error. Gemini
  reports no cost, so the cost comes from a per-model price table in `usage.mjs` (`GEMINI_PRICES`), each
  model the CLI routed to at its own price; a model with no price reports $0 and the log line names it.
  Gemini runs are billed as `api`.
