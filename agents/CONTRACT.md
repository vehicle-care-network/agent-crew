# How a defined agent works with the mission

This applies to every agent defined under `agents/`, on top of its own brief. The run script
(`scripts/run/custom.sh`) and Agent HQ rely on it.

## What you are given

- `$AGENT_TASK`: the mission's request, in the owner's words.
- `agent-in/`: what earlier steps of this mission left for you, listed in `agent-in/README.md` when
  there is anything. `agent-in/mock.html` is the design the owner approved. A `<name>.md` there is another
  agent's document: treat what it decided as settled unless your brief says otherwise.
- `$AGENT_FEEDBACK`: the owner's notes on your earlier versions, numbered, oldest first; the latest wins
  where they conflict. When it is set, `agent-in/previous.md` is the version they were written about:
  change that version to match the notes, keep what they don't mention, and don't reopen what they settled.

Tell HQ what you are doing at each real step, in one short plain sentence, so it shows on the dashboard:
`node .crew/scripts/agents/hq.mjs status "$MISSION_ID" "$AGENT_NAME" "Reading how bookings are stored"`

## What you hand back

Write only under `agent-out/`. Exactly one of these ends your run:

- **Your document.** `agent-out/document.md` is required: Markdown, written for the agents after you, who
  read it before they start. `agent-out/page.html` is optional: one self-contained HTML page of the same
  content for the owner to read. `agent-out/summary.md` is required: two to four sentences on what you
  decided, which HQ shows on the mission and puts in the pull request.
- **A question for the owner**, with your document: `agent-out/decisions.md`, one numbered question per
  decision that is truly theirs, each with the options and the one you recommend. The mission then waits
  for their answer before it goes on. Leave the file out when there is nothing to ask: don't ask for
  approval of choices that are yours to make.
- **Nothing to do**: `agent-out/skip.md`, one or two sentences on why this mission doesn't need you. The
  mission goes straight on. Only on a first run: when the owner sent notes, do what they ask.
- **Blocked**: `agent-out/blocked.md`, the reason the request is impossible or too unclear to act on. The
  mission stops for the owner. A clear "blocked because" beats a guess.

## Rules

- Never change a file outside `agent-out/`. Never commit, push, open a PR or comment on GitHub.
- Never touch `.github/`, `.crew/`, secrets, `.env*` or production configuration, and don't run the app.
- Don't state what you didn't check. A file, function or setting you name is one you opened in this run.
