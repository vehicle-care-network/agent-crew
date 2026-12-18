bump: minor

- **A defined agent's questions reach the owner as multiple choice.** Agent HQ has shown questions as
  options to pick, the agent's own pick chosen to start with, since it learned the format; no agent was
  writing it, so every question still arrived as a block of Markdown to answer by typing. Now
  `agents/CONTRACT.md` gives the format (`agent-out/decisions.json`: 1 to 5 questions, 2 to 4 options
  each, exactly one recommended, an optional `needs` between questions), and Atlas's and Penny's briefs
  point at it. `scripts/agents/decisions.mjs` checks a file with HQ's own rules: the agent runs
  `decisions.mjs check` before it finishes and is told what to fix, and `custom.sh` sends the questions as
  compact JSON when HQ will take them. A file that is out of shape still reaches the owner, written out as
  a numbered list, and `agent-out/decisions.md` is still sent when it is the only one there. Agents made
  in HQ follow the same contract, so they ask this way too.
