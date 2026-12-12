#!/usr/bin/env node
// The Gemini CLI policy for an agent's run: the same tool list each run script passes to run_claude
// (`Bash,Read,Glob,Grep,Write` for Iris), written as a policy file (`gemini --policy <file>`) that allows
// the matching Gemini tools and denies every other one, MCP tools and tools a newer CLI adds included.
// So a read-only agent on Gemini can't edit, exactly as on Claude.
//
//   node .crew/scripts/agents/gemini-policy.mjs <claude-tools> <out-file>    # writes the file, prints nothing
//
// Fails closed: a tool with no Gemini mapping, or an empty list, prints why to stderr, exits 1 and writes
// nothing, so a Gemini run can't start with a policy looser or narrower than the Claude run's.
//
// The runner that uses it should write the file outside the checkout (mktemp) so the agent can't edit it
// mid-run, `die` when this exits non-zero, and never pass --allowed-tools (deprecated).
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// Claude tool name → Gemini built-in tool names, checked against @google/gemini-cli 0.73.0
// (bundle/docs/reference/tools.md and the *_TOOL_NAME constants in its bundle).
export const GEMINI_TOOLS = Object.freeze({
  Bash: ['run_shell_command'],
  Read: ['read_file', 'read_many_files', 'list_directory'],
  Glob: ['glob'],
  Grep: ['grep_search'],
  Write: ['write_file'],
  Edit: ['replace'],
  WebFetch: ['web_fetch'],
  WebSearch: ['google_web_search'],
});

// A `--policy` file loads in Gemini's user tier (4 + priority/1000). Both rules sit above every rule the CLI
// adds in that tier from settings (4.1 to 4.95: trusted MCP servers, "always allow"), and far above the
// default tier, where `--approval-mode yolo` allows every tool at 1.998. The allow beats the deny.
export const ALLOW_PRIORITY = 999;
export const DENY_PRIORITY = 998;
export const DENY_MESSAGE = "This agent's run doesn't allow this tool.";

/** The Gemini tools for a comma-separated Claude tool list, sorted and de-duplicated. Throws on an unknown tool or an empty list. */
export function geminiTools(list) {
  const names = String(list ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!names.length) throw new Error('No tools');
  const out = new Set();
  for (const name of names) {
    if (!Object.hasOwn(GEMINI_TOOLS, name)) throw new Error(`No Gemini mapping for ${name}`);
    for (const tool of GEMINI_TOOLS[name]) out.add(tool);
  }
  return [...out].sort();
}

/** The policy file's TOML. Only names from GEMINI_TOOLS reach it, never raw input, so plain strings are safe. */
export function policyFor(list) {
  const tools = geminiTools(list);
  return [
    '# Written by .crew/scripts/agents/gemini-policy.mjs: the tools this agent may use, and nothing else.',
    '[[rule]]',
    `toolName = [${tools.map((t) => `"${t}"`).join(', ')}]`,
    'decision = "allow"',
    `priority = ${ALLOW_PRIORITY}`,
    '',
    '[[rule]]',
    'toolName = "*"',
    'decision = "deny"',
    `priority = ${DENY_PRIORITY}`,
    `denyMessage = "${DENY_MESSAGE}"`,
    '',
  ].join('\n');
}

function main(argv) {
  const [list, file] = argv;
  try {
    if (!file) throw new Error('Usage: gemini-policy.mjs <claude-tools> <out-file>');
    writeFileSync(file, policyFor(list));
  } catch (e) {
    process.stderr.write(`${e.message}\n`);
    return 1;
  }
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exit(main(process.argv.slice(2)));
