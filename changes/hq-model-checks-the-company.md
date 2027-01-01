- **`hq.mjs model` checks the model against the company HQ names.** HQ answers with the model's company
  as well as its name; a choice that company doesn't make (a `gemini-*` model HQ says is Anthropic's, a
  `claude-*` one it says is Google's) is now left out with a log line that names the company, and the run
  uses its fallback model, instead of starting a CLI on a choice HQ didn't mean. An OpenAI choice is left
  out the same way, as no run can start it yet. An HQ that doesn't name a company is judged by the model's
  name, as before.
