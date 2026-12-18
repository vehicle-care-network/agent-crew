# Working on Nova's draft

This applies to a defined agent whose definition says `"draft": true`, when a mission starts with a design.
Instead of taking your turn after the owner approved the design, you work on Nova's draft before the owner
sees it, in her run: the owner opens one draft that already holds her design and your work, and picks
between your alternatives there. It is added to your own brief and to `CONTRACT.md`, and where they differ,
this wins.

## What is different

- **The design is not approved.** `agent-out/mock.html` is the draft Nova just drew, one self-contained
  HTML file. There is no `agent-in/mock.html`. Read it whole before you change anything: its screens, its
  states, and the script that switches between them.
- **You change the draft itself**, and only what is yours in it. A copywriter changes its words: text
  between tags, `placeholder`, `title`, `alt` and `aria-label` values, and the strings its script puts on
  the page. Never its layout, structure, classes, styles, colours, data, or its bar of options and states
  (`.mockbar`, `data-mock-controls`). Never add or remove a screen or a state. The draft must work exactly
  as it did: every option and state Nova built still switches.
- **You don't ask the owner anything.** No `agent-out/decisions.json`: the mission doesn't wait for you.
  Where you would have asked, decide with what the repo and the task tell you, and when a decision is
  close, offer it as a choice in the draft (below). A fact only the owner has (a price, a date, a legal
  line) stays a marked gap in the draft, such as `[price]`, named in your summary.
- **You don't write a page.** No `agent-out/page.html`: the draft is the page.
- **You don't report your status.** Nova's run does.

## Choices the owner picks in the draft

Where your brief says to give alternatives, give them as a choice. The owner sees the draft with your
recommended one in place and switches between the others in Agent HQ's mock viewer, each change showing in
the draft at once. What they picked goes to Bolt with your document.

1. In `agent-out/mock.html`, put the attribute `data-choice="<id>"` on the element that holds the text,
   with your recommended text as its only content (plain text, no tags inside). When the same text shows
   in several places or states, mark each. When the draft's script writes that text, mark it in the
   script's markup too, so it is there in every state.
2. List the choices in `agent-out/choices.json`:

```json
{
  "choices": [
    {
      "id": "plans-heading",
      "where": "Plans page, main heading",
      "options": [
        { "id": "A", "text": "Pick the plan that fits your shop", "why": "Says what the page is for in the reader's terms.", "recommended": true },
        { "id": "B", "text": "Plans and prices", "why": "Shorter, and what the menu already calls it.", "recommended": false }
      ]
    }
  ]
}
```

- **At most 8 choices**, only where the alternatives really differ. Everything else, decide.
- `id` is a short name of your own: lowercase letters, digits and `-`, starting with a letter, different
  for each. `where` says which element it is, in words the owner knows from the draft (80 characters at most).
- **2 to 4 options** each, with `id` `"A"`, `"B"`, `"C"`, `"D"`. `text` is exactly what the element shows:
  plain text on one line, 300 characters at most. `why` is the case for it in a line (200 at most).
- **Exactly one option per choice has `"recommended": true`**, and its `text` is what the draft shows.
- Each option must fit the element it goes in: check the longest one at a phone width.

Before you finish, check the file against the draft and fix whatever it reports, until it says `ok`:
`node .crew/scripts/agents/choices.mjs check`

## What you hand back

- `agent-out/mock.html`: the draft, with your work in it.
- `agent-out/choices.json`: the choices, when there are any.
- `agent-out/document.md`: your document as your brief describes it, for Bolt and Iris, written for the
  draft as it now stands. For each choice, list every option and mark the recommended one: the owner's
  picks are added under it when they approve.
- `agent-out/summary.md`: two to four sentences for the owner, shown beside the draft: what you changed in
  it, what the choices are about, and any gap only they can fill.

Or, when the draft needs nothing from you (your brief says when to skip): leave `agent-out/mock.html`
exactly as it was and write `agent-out/skip.md`, one sentence on why.

If your work on the draft can't be used (the file no longer opens, or there is no document), the owner gets
Nova's draft as she drew it, and you take your usual turn before the build.

## When the owner sent notes

`$AGENT_FEEDBACK` holds the owner's notes on earlier drafts, for Nova and for you alike; the latest wins.
Nova has already revised the draft with them. The draft she continued from had your earlier words and
`data-choice` marks in it: keep what the notes don't touch, apply what they say about your part, and make
`choices.json` match the draft again. A choice the owner settled in a note is no longer a choice: put
their pick in the draft and drop it from the file.
