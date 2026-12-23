- **A Gemini run says when it has no `GEMINI_API_KEY`.** The Gemini credential now has a name,
  `GEMINI_API_KEY`, in `scripts/run/common.sh` and `docs/reference.md`. A run on a `gemini-*` model whose
  sandbox has the `gemini` CLI but no key stops before Gemini starts and names the missing key, as it
  already did for a missing CLI; an agent going over Nova's draft is left out instead, and Nova's run goes
  on. `check.mjs` flags a `gemini-*` model in `.github/agents/models.default.json` on a repo that runs on
  GitHub Actions (those runs only start Claude), says a `GEMINI_API_KEY` secret doesn't stand in for the
  Claude one, and with `--sandbox` lists what HQ needs for Gemini: the CLI, the key and
  `generativelanguage.googleapis.com` allowed by the firewall.
