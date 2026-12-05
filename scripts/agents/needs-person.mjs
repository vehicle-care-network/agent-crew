#!/usr/bin/env node
// A step only a person can take, as an agent wrote it in agent-out/needs-person.json, made into the report
// Agent HQ takes (`needsPerson`). HQ hands the step to a person at once, with the exact command to copy,
// instead of treating the run as a failure: no retry, no root-cause reading, no repair.
//
//   node .crew/scripts/agents/needs-person.mjs <agent> [file]     # prints the report as JSON
//   node .crew/scripts/agents/needs-person.mjs --blocked [file]   # prints the same step as a blocked note
//
// Exits 1 and prints nothing when the file is missing, isn't JSON or has no title: the caller then goes
// on as if it weren't there, and the run ends the way it would have.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const KINDS = ['setting', 'secret', 'index', 'dns', 'access', 'decision', 'check', 'outside', 'other'];

const line = (v, max) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const block = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** The step as written, made safe; null when it doesn't say what to do. */
export function readStep(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const title = line(raw.title, 200);
  if (!title) return null;
  const kind = KINDS.includes(raw.kind) ? raw.kind : 'other';
  const command = block(raw.command, 1000);
  const where = line(raw.where, 300);
  return {
    kind,
    title,
    detail: block(raw.detail, 2000),
    ...(command ? { command } : {}),
    ...(where ? { where } : {}),
    // Only an outside cause can be "nothing for anyone to do", and only when the agent says so outright.
    action: !(kind === 'outside' && raw.action === false),
  };
}

export const report = (agent, step) => ({ agent, type: 'needsPerson', ...step });

/** The same step as a blocked note, for an HQ that doesn't take the report yet. */
export function blockedNote(step) {
  return [`# Blocked: ${step.title}`, step.detail, step.where ? `Where: ${step.where}` : '', step.command ? `Command: ${step.command}` : ''].filter(Boolean).join('\n');
}

function main(argv) {
  const [first, file = 'agent-out/needs-person.json'] = argv;
  if (!first) return 1;
  let step = null;
  try {
    step = readStep(JSON.parse(readFileSync(file, 'utf8')));
  } catch {
    return 1;
  }
  if (!step) return 1;
  process.stdout.write(first === '--blocked' ? `${blockedNote(step)}\n` : `${JSON.stringify(report(first, step))}\n`);
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exit(main(process.argv.slice(2)));
