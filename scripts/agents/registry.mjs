/**
 * The crew's defined agents: every `agents/<name>/agent.json` in the crew repo, checked. An agent defined
 * there needs no workflow, no run script and no change in Agent HQ: `scripts/run/custom.sh` runs it from
 * its definition, and HQ reads the same files to place it in a mission (see agents/README.md).
 *
 *   node scripts/agents/registry.mjs check [dir]        # every definition; exits 1 naming what is wrong
 *   node scripts/agents/registry.mjs get <name> [dir]   # one checked definition, as JSON
 *
 * `dir` is the folder holding the agents (default: `agents` beside `scripts/`, which is `.crew/agents`
 * in a run). Agent HQ validates with the same rules (its lib/crewAgents/schema.ts); keep the two in step.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The agents the crew ships as code. A definition can't take one of their names. */
export const CORE_AGENTS = ['bolt', 'iris', 'patch', 'scout', 'radar', 'rocket', 'nova', 'shep'];
/** Names HQ uses for people and for its own bookkeeping. */
export const RESERVED = [...CORE_AGENTS, 'dev', 'cap', 'custom', 'you', 'hq'];

/**
 * Where in a mission a defined agent can run. `wired` are the ones HQ acts on today; the rest are named
 * so a definition can be written against them, and fail the check until HQ runs them.
 */
export const SLOTS = {
  'before-build': { wired: true, when: 'after the design is approved (or Nova found nothing to design), before Bolt builds' },
  'before-design': { wired: false, when: 'before Nova sketches' },
  'before-review': { wired: false, when: 'after Bolt opens the PR, before Iris reviews' },
  'after-review': { wired: false, when: 'after Iris approves, before Scout tests' },
  'before-release': { wired: false, when: 'before Rocket cuts a release' },
  'after-deploy': { wired: false, when: 'after a production deploy' },
};

/** What a defined agent hands back, which decides what HQ does with it. */
export const KINDS = {
  document: { wired: true, what: 'a page for people and a Markdown file for the agents after it' },
  verdict: { wired: false, what: 'pass, or changes for Patch' },
  findings: { wired: false, what: 'a list to turn into ideas or missions' },
  changes: { wired: false, what: 'commits on the branch' },
};

/** What a definition can ask to be given. Other agents' documents are named by their `produces.name`. */
export const BUILT_IN_READS = ['task', 'mock'];
export const GATES = ['never', 'when-flagged', 'always'];

/**
 * What a defined agent works with, which decides the sandbox Agent HQ gives it. `code`: the repo checked
 * out and a shell, and no web tools. `web`: search and pages on the open internet, in a sandbox with no
 * code, no GitHub token and no credential inside it. Never both: an agent that reads the web can be steered
 * by what it reads, so it is kept away from anything worth taking (agents/WEB.md).
 */
export const ACCESS = ['code', 'web'];
/** The only thing an agent on the web is given: the request. A design or another agent's document could leave with it. */
export const WEB_READS = ['task'];

const NAME_RE = /^[a-z][a-z0-9]{1,19}$/;
const DOC_RE = /^[a-z][a-z0-9-]{1,29}$/;
const COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const MODEL_RE = /^claude-[a-z0-9-]+$/;
const FILE_RE = /^[\w][\w.-]*$/;
export const AVATAR_MAX_BYTES = 8 * 1024;
export const LIMITS = { turns: { min: 10, max: 200, default: 80 }, minutes: { min: 5, max: 60, default: 45 } };

const str = (v) => (typeof v === 'string' ? v.trim() : '');
const within = (v, { min, max }) => Number.isInteger(v) && v >= min && v <= max;

/**
 * One `agent.json`, parsed, as `{ agent, errors }`. `folder` is the name of its folder, which the
 * definition's `name` must match. Defaults are filled in, so callers read every field without guards.
 */
export function checkAgent(raw, folder) {
  const errors = [];
  const bad = (msg) => errors.push(msg);
  const d = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  if (d !== raw) bad('agent.json must be a JSON object');

  const name = str(d.name);
  if (!NAME_RE.test(name)) bad('"name" must be 2 to 20 lowercase letters or digits, starting with a letter');
  else if (RESERVED.includes(name)) bad(`"name" can't be "${name}": that name is taken by the crew or by HQ`);
  else if (folder && name !== folder) bad(`"name" is "${name}" but the folder is "${folder}"; they must match`);

  const title = str(d.title) || (name ? name[0].toUpperCase() + name.slice(1) : '');
  if (title.length > 24) bad('"title" must be 24 characters or fewer');

  const description = str(d.description);
  if (!description) bad('"description" is required: one line on what this agent is, shown beside its name');
  else if (description.length > 160) bad('"description" must be 160 characters or fewer');

  const c = d.character && typeof d.character === 'object' ? d.character : {};
  const color = str(c.color) || '#9aa3d6';
  if (!COLOR_RE.test(color)) bad('"character.color" must be a hex colour like #4b7bec');
  const avatar = str(c.avatar);
  if (avatar && (!FILE_RE.test(avatar) || !avatar.endsWith('.svg'))) bad('"character.avatar" must be an .svg file name in the agent\'s folder');
  const voice = str(c.voice).slice(0, 200);

  const responsibility = str(d.responsibility) || 'BRIEF.md';
  if (!FILE_RE.test(responsibility) || !responsibility.endsWith('.md')) bad('"responsibility" must be a .md file name in the agent\'s folder (the brief)');

  const runs = str(d.runs);
  if (!SLOTS[runs]) bad(`"runs" must be one of: ${Object.keys(SLOTS).join(', ')}`);
  else if (!SLOTS[runs].wired) bad(`"runs": "${runs}" is not wired into HQ yet; today a defined agent can run: ${Object.keys(SLOTS).filter((s) => SLOTS[s].wired).join(', ')}`);

  const p = d.produces && typeof d.produces === 'object' ? d.produces : {};
  const kind = str(p.kind);
  if (!KINDS[kind]) bad(`"produces.kind" must be one of: ${Object.keys(KINDS).join(', ')}`);
  else if (!KINDS[kind].wired) bad(`"produces.kind": "${kind}" is not wired into HQ yet; today a defined agent can produce: ${Object.keys(KINDS).filter((k) => KINDS[k].wired).join(', ')}`);
  const docName = str(p.name);
  if (!DOC_RE.test(docName)) bad('"produces.name" must be 2 to 30 lowercase letters, digits or dashes: what later agents call this document');
  else if (BUILT_IN_READS.includes(docName)) bad(`"produces.name" can't be "${docName}": HQ already gives every agent that`);
  const docTitle = str(p.title) || (docName ? docName[0].toUpperCase() + docName.slice(1).replace(/-/g, ' ') : '');
  if (docTitle.length > 40) bad('"produces.title" must be 40 characters or fewer');

  const access = d.access === undefined ? 'code' : d.access;
  const web = access === 'web';
  if (!ACCESS.includes(access)) bad(`"access" must be one of: ${ACCESS.join(', ')}`);

  const reads = d.reads === undefined ? ['task'] : d.reads;
  if (!Array.isArray(reads) || reads.some((r) => typeof r !== 'string' || !(BUILT_IN_READS.includes(r) || DOC_RE.test(r)))) {
    bad(`"reads" must be a list of ${BUILT_IN_READS.join(', ')} or another agent's document name`);
  } else if (reads.includes(docName)) bad('"reads" can\'t name the agent\'s own document');
  // What an agent on the web is given could leave with it: it gets the request and nothing else of the mission's.
  else if (web && reads.some((r) => !WEB_READS.includes(r))) bad('"reads" can only be ["task"] for an agent on the web: a design or another agent\'s document could leave with it');

  // On the web the default is to wait, and nothing else is allowed: the owner reads what came from the internet before any agent acts on it.
  const gate = d.gate === undefined ? (web ? 'always' : 'when-flagged') : d.gate;
  if (!GATES.includes(gate)) bad(`"gate" must be one of: ${GATES.join(', ')}`);
  else if (web && gate !== 'always') bad('"gate" must be "always" for an agent on the web: you read what it brought back before any agent acts on it');

  const canSkip = d.canSkip === undefined ? true : d.canSkip;
  if (typeof canSkip !== 'boolean') bad('"canSkip" must be true or false');
  const enabled = d.enabled === undefined ? false : d.enabled;
  if (typeof enabled !== 'boolean') bad('"enabled" must be true or false');

  const model = str(d.model);
  if (!MODEL_RE.test(model)) bad('"model" is required: a Claude model id such as claude-opus-5-5');

  const l = d.limits && typeof d.limits === 'object' ? d.limits : {};
  const turns = l.turns === undefined ? LIMITS.turns.default : l.turns;
  if (!within(turns, LIMITS.turns)) bad(`"limits.turns" must be a whole number from ${LIMITS.turns.min} to ${LIMITS.turns.max}`);
  const minutes = l.minutes === undefined ? LIMITS.minutes.default : l.minutes;
  if (!within(minutes, LIMITS.minutes)) bad(`"limits.minutes" must be a whole number from ${LIMITS.minutes.min} to ${LIMITS.minutes.max}`);

  const order = d.order === undefined ? 100 : d.order;
  if (!within(order, { min: 0, max: 1000 })) bad('"order" must be a whole number from 0 to 1000 (lower runs first among agents in the same place)');

  // It joins Nova on a draft (agents/DRAFT.md): in her run and on her file, so only an agent in the code whose
  // document goes to the build.
  const draft = d.draft === undefined ? false : d.draft;
  if (typeof draft !== 'boolean') bad('"draft" must be true or false');
  else if (draft && (runs !== 'before-build' || web || kind !== 'document')) bad('"draft": true needs "runs": "before-build", "access": "code" and a document: the agent works on Nova\'s draft in her run, and its document goes to the build');

  const agent = {
    name,
    title,
    description,
    character: { color, avatar, voice },
    responsibility,
    runs,
    access: web ? 'web' : 'code',
    reads: Array.isArray(reads) ? reads : ['task'],
    produces: { kind, name: docName, title: docTitle },
    gate,
    canSkip,
    enabled,
    model,
    limits: { turns, minutes },
    order,
    draft: draft === true,
  };
  return { agent, errors };
}

/**
 * Every definition under `dir`, as `{ agents, errors }`: `errors` are lines naming the folder and what is
 * wrong, including what only shows across definitions (two agents producing the same document, an agent
 * reading a document nobody before it produces).
 */
export function loadRegistry(dir) {
  const agents = [];
  const errors = [];
  if (!existsSync(dir)) return { agents, errors };
  for (const folder of readdirSync(dir).sort()) {
    const base = join(dir, folder);
    if (!statSync(base).isDirectory()) continue;
    const file = join(base, 'agent.json');
    if (!existsSync(file)) {
      errors.push(`${folder}: no agent.json`);
      continue;
    }
    let raw;
    try {
      raw = JSON.parse(readFileSync(file, 'utf8'));
    } catch (e) {
      errors.push(`${folder}: agent.json is not valid JSON (${e.message.replace(/\s+/g, ' ')})`);
      continue;
    }
    const { agent, errors: own } = checkAgent(raw, folder);
    for (const e of own) errors.push(`${folder}: ${e}`);
    if (own.length) continue;
    if (!existsSync(join(base, agent.responsibility))) errors.push(`${folder}: the brief ${agent.responsibility} is missing`);
    else if (!readFileSync(join(base, agent.responsibility), 'utf8').trim()) errors.push(`${folder}: the brief ${agent.responsibility} is empty`);
    if (agent.character.avatar) {
      const av = join(base, agent.character.avatar);
      if (!existsSync(av)) errors.push(`${folder}: the avatar ${agent.character.avatar} is missing`);
      else if (statSync(av).size > AVATAR_MAX_BYTES) errors.push(`${folder}: the avatar is over ${AVATAR_MAX_BYTES / 1024} KB`);
      else if (/<script|<foreignObject|\son\w+\s*=|javascript:/i.test(readFileSync(av, 'utf8'))) errors.push(`${folder}: the avatar must be plain SVG: no scripts, event handlers or foreignObject`);
    }
    agents.push(agent);
  }
  agents.sort((x, y) => x.order - y.order || x.name.localeCompare(y.name));
  const makers = new Map();
  for (const a of agents) {
    if (makers.has(a.produces.name)) errors.push(`${a.name}: "${a.produces.name}" is already produced by ${makers.get(a.produces.name)}; give this document its own name`);
    else makers.set(a.produces.name, a.name);
  }
  for (const a of agents) {
    for (const r of a.reads) {
      if (BUILT_IN_READS.includes(r)) continue;
      const maker = agents.find((x) => x.produces.name === r);
      if (!maker) errors.push(`${a.name}: reads "${r}", which no defined agent produces`);
      else if (maker.runs === a.runs && agents.indexOf(maker) > agents.indexOf(a)) errors.push(`${a.name}: reads "${r}", but ${maker.name} runs after it; give ${maker.name} a lower "order"`);
    }
  }
  return { agents, errors };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [command, ...rest] = process.argv.slice(2);
  const defaultDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'agents');
  if (command === 'check') {
    const { agents, errors } = loadRegistry(rest[0] || defaultDir);
    if (errors.length) {
      for (const e of errors) console.error(`[CrewAgents] ${e}`);
      process.exit(1);
    }
    console.log(`[CrewAgents] ${agents.length} defined agent${agents.length === 1 ? '' : 's'}${agents.length ? `: ${agents.map((a) => `${a.name} (${a.runs})`).join(', ')}` : ''}`);
  } else if (command === 'get') {
    const [name, dir] = rest;
    const { agents, errors } = loadRegistry(dir || defaultDir);
    const agent = agents.find((a) => a.name === name);
    const own = errors.filter((e) => e.startsWith(`${name}:`));
    if (!agent || own.length) {
      console.error(`[CrewAgents] ${own[0] ?? `No agent named "${name}" is defined in the crew`}`);
      process.exit(1);
    }
    console.log(JSON.stringify(agent));
  } else {
    console.error('Usage: registry.mjs check [dir] | get <name> [dir]');
    process.exit(1);
  }
}
