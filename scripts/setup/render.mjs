/**
 * Renders the crew's briefs for one repo. Run from the repo root after the crew is laid into `.crew/`.
 *
 * Reads `.github/agents/crew.json` (the repo's answers: product, commands, paths, Scout settings) and
 * fills `{{key.path}}` placeholders in every file under `.crew/briefs/`, `.crew/scout/PROMPT.md` and the
 * defined agents' briefs under `.crew/agents/`.
 * `{{notes:NAME}}` becomes the contents of `.github/agents/NAME.notes.md` when that file exists (the
 * repo's own additions to a brief), otherwise nothing. Unknown placeholders fail the run: a brief with a
 * hole in it would send an agent off guessing.
 *
 * Also writes the GitHub Actions outputs the workflows need (node version, Scout port and base URL).
 */
import { appendFileSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { CONFIG, REQUIRED, lookupIn, parseConfig } from './required.mjs';

if (!existsSync(CONFIG)) {
  console.error(`[CrewSetup] ${CONFIG} is missing. Every repo the crew works in needs one; see SETUP.md in the agent-crew repo.`);
  process.exit(1);
}
const { config, error } = parseConfig(readFileSync(CONFIG, 'utf8'));
if (error) {
  console.error(error);
  process.exit(1);
}

const missing = REQUIRED.filter((k) => lookup(k) === undefined);
if (missing.length) {
  console.error(`[CrewSetup] ${CONFIG} is missing: ${missing.join(', ')}`);
  process.exit(1);
}

function lookup(path) {
  return lookupIn(config, path);
}

function render(file) {
  const src = readFileSync(file, 'utf8');
  const unknown = [];
  const out = src.replace(/\{\{\s*([\w.:-]+)\s*\}\}/g, (whole, key) => {
    if (key.startsWith('notes:')) {
      const path = `.github/agents/${key.slice(6)}.notes.md`;
      return existsSync(path) ? readFileSync(path, 'utf8').trim() : '';
    }
    const v = lookup(key);
    if (v === undefined) {
      unknown.push(key);
      return whole;
    }
    return Array.isArray(v) ? v.map(String).join(', ') : String(v);
  });
  if (unknown.length) {
    console.error(`[CrewSetup] ${file} uses keys ${CONFIG} does not define: ${unknown.join(', ')}`);
    process.exit(1);
  }
  writeFileSync(file, out);
}

for (const name of readdirSync('.crew/briefs')) if (name.endsWith('.md')) render(`.crew/briefs/${name}`);
render('.crew/scout/PROMPT.md');
// Defined agents (agents/README.md): each one's brief, and the rules they share. `{{notes:NAME}}` reads the
// repo's `.github/agents/NAME.notes.md` for them as for the others.
if (existsSync('.crew/agents')) {
  for (const entry of readdirSync('.crew/agents', { withFileTypes: true })) {
    // The README documents the format and shows placeholders as examples: it is not a brief.
    if (entry.isFile() && entry.name.endsWith('.md') && entry.name !== 'README.md') render(`.crew/agents/${entry.name}`);
    if (!entry.isDirectory()) continue;
    for (const name of readdirSync(`.crew/agents/${entry.name}`)) if (name.endsWith('.md')) render(`.crew/agents/${entry.name}/${name}`);
  }
}

// The repo's Node: .nvmrc, else crew.json "node". A repo that states neither gets the current LTS on
// GitHub Actions (setup-node reads `lts/*`) and whatever its runner has anywhere else: the crew pins nothing.
const node = (existsSync('.nvmrc') ? readFileSync('.nvmrc', 'utf8').trim() : '') || String(config.node ?? 'lts/*');
const port = Number(config.scout.port);
const outputs = { node, scout_port: String(port), scout_base_url: `http://localhost:${port}` };
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, Object.entries(outputs).map(([k, v]) => `${k}=${v}\n`).join(''));
console.log(`[CrewSetup] Rendered the briefs for ${config.product.split(',')[0]}; node ${node}, Scout on ${outputs.scout_base_url}`);
