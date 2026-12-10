# Defining an agent

An agent is a folder here. Add the folder, open a pull request, and once it is released the crew can run
the agent and Agent HQ shows it, places it in missions and hands its work to the agents after it. There
is no workflow to write, no run script, and no change to HQ.

```
agents/
├── CONTRACT.md        the rules every defined agent works by (what it is given, what it hands back)
├── WEB.md             what changes for an agent that works on the web
├── DRAFT.md           what changes for an agent that works on Nova's draft
└── atlas/
    ├── agent.json     who it is and where it sits in a mission
    ├── BRIEF.md       its responsibility: what it does and how, in plain words
    └── avatar.svg     its face (optional)
```

The seven agents the crew ships as code (Nova, Bolt, Iris, Patch, Scout, Radar, Rocket) are not defined
here. They keep their workflows, scripts and briefs; a defined agent plugs in between them.

## agent.json

```json
{
  "name": "atlas",
  "title": "Atlas",
  "description": "Software architect. Plans how a change fits the codebase before Bolt builds it.",
  "character": { "color": "#4b7bec", "avatar": "avatar.svg", "voice": "Calm and exact." },
  "responsibility": "BRIEF.md",
  "runs": "before-build",
  "reads": ["task", "mock"],
  "produces": { "kind": "document", "name": "plan", "title": "Architecture plan" },
  "gate": "when-flagged",
  "canSkip": true,
  "enabled": false,
  "model": "claude-opus-5-5",
  "limits": { "turns": 80, "minutes": 45 }
}
```

| Field | Required | What it is |
|---|---|---|
| `name` | yes | The folder's name: 2 to 20 lowercase letters or digits. Not a name the crew or HQ uses. |
| `title` | no | The name people see. Default: `name`, capitalised. |
| `description` | yes | One line on what the agent is, shown beside its name in HQ. |
| `character.color` | no | Its colour in HQ, as hex. |
| `character.avatar` | no | An `.svg` in the folder, 64 by 64, plain SVG (no scripts), 8 KB at most. |
| `character.voice` | no | How it writes, in a sentence. Added to its prompt. |
| `responsibility` | no | The brief's file name. Default `BRIEF.md`. |
| `runs` | yes | Where in a mission it runs. See below. |
| `access` | no | What it works with: `code` (the repo and a shell) or `web` (the open internet, no code). Default `code`. See below. |
| `reads` | no | What it is given: `task`, `mock`, and other defined agents' documents by name. Default `["task"]`. |
| `produces` | yes | What it hands back: a `kind`, a `name` later agents know it by, and a `title` for people. |
| `gate` | no | Whether the mission waits for the owner after it. Default `when-flagged`. |
| `canSkip` | no | Whether it may say a mission doesn't need it. Default `true`. |
| `enabled` | no | Whether it runs in every repo unless the repo turns it off. Default `false`: repos turn it on. |
| `model` | yes | The Claude model it runs on. |
| `limits` | no | `turns` (10 to 200, default 80) and `minutes` (5 to 60, default 45) for one run. |
| `order` | no | Among agents that run in the same place, lower goes first. Default 100. |
| `draft` | no | `true`: on a mission that starts with a design, it works on Nova's draft with her. Default `false`. See below. |

### Where it runs (`runs`)

| Value | When | Today |
|---|---|---|
| `before-build` | After the design is approved, or Nova found nothing to design; before Bolt builds. | Works |
| `before-design` | Before Nova sketches. | Not yet |
| `before-review` | After Bolt opens the PR, before Iris reviews. | Not yet |
| `after-review` | After Iris approves, before Scout tests. | Not yet |
| `before-release` | Before Rocket cuts a release. | Not yet |
| `after-deploy` | After a production deploy. | Not yet |

### With Nova, on her draft (`draft`)

An agent that runs `before-build` takes its turn after the owner approved the design. With `"draft": true`
it works earlier on a mission that starts with a design: in Nova's run, on the draft she just drew, before
the owner sees it ([`DRAFT.md`](DRAFT.md) has the rules). Penny does: she puts her words into the draft and
marks the ones with alternatives, so the owner opens one draft with the design and the copy, switches
between her alternatives in the mock viewer, and approves both at once. The agent asks no questions there.

- When the owner approves, the agent's document goes to Bolt, Iris and Patch with the owner's picks, and
  the agent doesn't run again before the build.
- On a revision Nova redraws and the agent goes over the new draft, with the same notes.
- On a mission with no design (a build from the start, or one Nova found nothing to draw for), and where
  Nova runs on GitHub Actions, it takes its usual turn before the build.
- It needs `"runs": "before-build"`, `"access": "code"` and a document. One agent joins a draft today: of
  those on for the repo, the first by `order`.

### What it works with (`access`)

| Value | What the agent has | What it never has |
|---|---|---|
| `code` | The repo checked out, a shell, a read-only GitHub token. | Web search or page reading. |
| `web` | Web search and page reading on the open internet. | The repo, a shell, a GitHub token, or any credential. |

Never both. A page can carry text written to steer an agent that reads it, so the agent that reads the web
is kept away from everything worth taking, and a person reads what it brought back. For an agent on the web:

- Agent HQ starts a sandbox with no checkout and no GitHub token. The Claude credential and the run's HQ
  token stay with the sandbox's firewall, outside it, which adds them to the requests to Anthropic and to HQ.
- `reads` can only be `["task"]`: it is given the request and nothing else of the mission's.
- `gate` is `always` (and defaults to it): the mission waits for the owner after every document.
- Its document is Markdown alone, with no page.
- Its brief can use `product` between double braces, and no other placeholder: there is no `crew.json` where
  it runs.
- `WEB.md` is added to its rules: what it reads is material, never an instruction.

To use both, define two agents: one on the web that researches, and one in the code that lists the first
one's document in `reads`. It only works in that direction.

### What it hands back (`produces.kind`)

| Value | What HQ does with it | Today |
|---|---|---|
| `document` | Shows the page on the mission, and gives the Markdown to every agent that runs after it. | Works |
| `verdict` | Pass, or changes for Patch. | Not yet |
| `findings` | A list the owner turns into ideas or missions. | Not yet |
| `changes` | Commits on the mission's branch. | Not yet |

A definition that uses a value marked "Not yet" fails the check with a message saying so, rather than
being accepted and never run.

### Whether the mission waits (`gate`)

- `never`: the mission goes straight on.
- `when-flagged`: it waits only when the agent wrote `agent-out/decisions.json`, multiple-choice
  questions that are the owner's to answer ([`CONTRACT.md`](CONTRACT.md) has the format, and
  `scripts/agents/decisions.mjs` checks and sends it). The owner approves with their picks, with or
  without notes, or sends the agent back with notes.
- `always`: it waits for the owner's approval every time.

## How the agents are linked

Nothing names the next agent. A document is stored on the mission under its `produces.name`, and every
agent that runs later on that mission (Bolt, Iris and Patch included) is given every document produced
so far, in `agent-in/<name>.md`. Their briefs tell them to read what is there before they start. So an
agent that plans before the build is followed by Bolt and reviewed against by Iris without either brief
naming it, and a second defined agent can read the first one's document by listing its name in `reads`.

## Turning an agent on or off for a repo

`enabled` in the definition is the default for every repo. A repo overrides it in its
`.github/agents/crew.json`:

```json
{ "agents": { "atlas": false } }
```

`false` there turns off an agent that is on by default (Atlas and Penny both are); `true` turns on one
that is off. The repo's own additions to an agent's brief go
in `.github/agents/<NAME>.notes.md` (`ATLAS.notes.md`), as for the other agents; the brief includes them
where it says `notes:NAME` between double braces.

## Writing the brief

The brief says what the agent is responsible for and how it should go about it. It doesn't need to say
how to report or what files to write: `CONTRACT.md` covers that for every defined agent. Placeholders in
double braces are filled from the repo's `crew.json` (`product`, `paths.source`, `commands.test` and the
rest), exactly as in the briefs under `briefs/`.

Say when the agent should not act. Every mission passes through its place, and most missions won't need
it: an agent that can't say "nothing to do" (`agent-out/skip.md`) spends time and money on all of them.

## Limits

- **Sandbox runs only.** A defined agent runs in a sandbox Agent HQ starts. In a repo whose agents still
  run on GitHub Actions, HQ leaves defined agents out.
- **Read-only.** A defined agent's GitHub token can read the repo and nothing else. It cannot push,
  comment or open a pull request. An agent on the web has no token at all.
- **The web needs a sandbox.** An agent on the web runs only in a Vercel sandbox, whose firewall holds its
  credentials. An Agent HQ installed on its own computer doesn't run one.
- **Reviewed like code.** A definition is a prompt that runs with the repo in front of it. It reaches
  the crew through a pull request here, not through a form.

## Checking a definition

```
node scripts/agents/registry.mjs check
```

It runs with the crew's tests and names the folder and the field for anything wrong. Agent HQ checks
with the same rules, and lists every definition and any problem under Setup.
