# How a defined agent works with the mission

This applies to every agent defined under `agents/`, on top of its own brief. The run script
(`scripts/run/custom.sh`) and Agent HQ rely on it.

An agent whose definition says `"draft": true` works differently on a mission that starts with a design:
it goes over Nova's draft in her run, before the owner sees it. [`DRAFT.md`](DRAFT.md) says what changes
then; your prompt tells you when it applies.

## What you are given

- `$AGENT_TASK`: the mission's request, in the owner's words.
- `agent-in/`: what earlier steps of this mission left for you. `agent-in/mock.html` is the design the
  owner approved. A `<name>.md` there is another agent's document, and those are listed in
  `agent-in/README.md`: treat what they decided as settled unless your brief says otherwise.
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
- **Questions for the owner**, with your document: `agent-out/decisions.json`, one multiple-choice
  question per decision that is truly theirs. The mission then waits for their answers before it goes on.
  Leave the file out when there is nothing to ask: don't ask for approval of choices that are yours to
  make. The format is under "Questions for the owner" below.
- **Nothing to do**: `agent-out/skip.md`, one or two sentences on why this mission doesn't need you. The
  mission goes straight on. Only on a first run: when the owner sent notes, do what they ask.
- **Blocked**: `agent-out/blocked.md`, the reason the request is impossible or too unclear to act on. The
  mission stops for the owner. A clear "blocked because" beats a guess.

## Questions for the owner (`agent-out/decisions.json`)

The owner answers on the mission, by picking: each question shows its options with yours already chosen,
so agreeing with you is one click. They can also write their own answer to any question, so never add an
"other" or "something else" option. Write the file as JSON in exactly this shape:

```json
{
  "questions": [
    {
      "id": "rows",
      "question": "How many rows can one export hold?",
      "context": "The route must finish inside its 60 second limit.",
      "options": [
        { "id": "A", "label": "Up to 50,000", "detail": "Streams inside the limit. No new parts.", "recommended": true },
        { "id": "B", "label": "Up to 250,000, emailed as a link", "detail": "Needs a background job and an email. A larger change.", "recommended": false, "needs": { "delivery": "B" } }
      ]
    },
    {
      "id": "delivery",
      "question": "How does the file reach the person?",
      "context": "",
      "options": [
        { "id": "A", "label": "Downloads in the browser", "detail": "What the other exports do.", "recommended": true },
        { "id": "B", "label": "A link by email", "detail": "The only way a file this large can arrive.", "recommended": false }
      ]
    }
  ]
}
```

- **1 to 5 questions**, in the order to answer them. `id` is a short name of your own (letters, digits,
  `-`, `_`), different for each. `question` is one plain sentence, 200 characters at most. `context` is
  why you are asking or what it depends on, 600 at most, or `""`.
- **2 to 4 options** each, with `id` `"A"`, `"B"`, `"C"`, `"D"`. `label` is the choice in a few words
  (120 at most). `detail` is what picking it means: what it costs, what it changes, what it rules out
  (600 at most). Options are real alternatives that can each be built, never "yes" against "no, do it
  properly".
- **Exactly one option per question has `"recommended": true`**: your pick. Say why in its `detail`.
- **`needs`** is optional, for an option that only makes sense with one answer to another question:
  `{ "<other question's id>": "<that option's id>" }`. Picking it sets that answer for the owner. Your own
  picks must agree with each other's `needs`.
- No Markdown inside the text, and nothing the owner needs to open a file to understand: name the thing,
  the number, the consequence.

Before you finish, check the file and fix whatever it reports, until it says `ok`:
`node .crew/scripts/agents/decisions.mjs check`

A file that isn't in this shape still reaches the owner, as plain text they must answer by typing.
`agent-out/decisions.md`, the format before this one, is read only when there is no `decisions.json`.

## Rules

- Never change a file outside `agent-out/`. Never commit, push, open a PR or comment on GitHub.
- Never touch `.github/`, `.crew/`, secrets, `.env*` or production configuration, and don't run the app.
- Don't state what you didn't check. A file, function or setting you name is one you opened in this run.
