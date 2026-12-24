import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { geminiCost, readClaude, readGemini } from './usage.mjs';

const script = new URL('./usage.mjs', import.meta.url).pathname;

// Runs usage.mjs on an execution file holding `init` and a result, without HQ, and returns its log line.
function usageLine(init, env = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'usage-'));
  const file = join(dir, 'execution.json');
  const result = { type: 'result', total_cost_usd: 0.37, num_turns: 9, duration_ms: 1000, usage: {} };
  writeFileSync(file, JSON.stringify([{ type: 'system', subtype: 'init', model: 'claude-opus-5-5', apiKeySource: 'none', ...init }, result]));
  const { AGENT_HQ_URL, AGENT_RUN_EFFORT, ...rest } = process.env;
  return execFileSync('node', [script, file, 'bolt', 'build'], { env: { ...rest, ...env }, encoding: 'utf8' }).trim();
}

test('reports the effort the run exported', () => {
  assert.match(usageLine({}, { AGENT_RUN_EFFORT: 'high' }), /claude-opus-5-5, effort high, subscription/);
});

test("prefers the init message's effort when Claude reports one", () => {
  assert.match(usageLine({ effort: 'max' }, { AGENT_RUN_EFFORT: 'high' }), /effort max/);
});

test('leaves effort out when nothing sets it', () => {
  const line = usageLine({});
  assert.doesNotMatch(line, /effort/);
  assert.match(line, /claude-opus-5-5, subscription/);
});

// Real Gemini CLI streams, captured on 2026-12-23 with `gemini -p … --output-format stream-json | jq -s .`:
// gemini-execution.json with `--model auto` (the CLI routed to gemini-3.5-flash-lite and gemini-3.8-flash),
// gemini-execution-error.json with `--model gemini-no-such-model`.
// The in-process readers below read AGENT_RUN_EFFORT; run_claude exports it when the crew runs these tests.
delete process.env.AGENT_RUN_EFFORT;
const fixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));

// Runs usage.mjs on `messages`, without HQ, and returns its output.
function usageOutput(messages) {
  const file = join(mkdtempSync(join(tmpdir(), 'usage-')), 'execution.json');
  writeFileSync(file, JSON.stringify(messages));
  const { AGENT_HQ_URL, AGENT_RUN_EFFORT, ...env } = process.env;
  return execFileSync('node', [script, file, 'bolt', 'build'], { env, encoding: 'utf8' }).trim();
}

test('reads a Gemini run: the main model, turns, duration and uncached tokens, billed to the API', () => {
  const { costUsd, unpriced, ...run } = readGemini(fixture('gemini-execution.json'));
  assert.deepEqual(run, {
    model: 'gemini-3.8-flash',
    effort: undefined,
    billing: 'api',
    error: null,
    turns: 1,
    durationMs: 7362,
    tokens: { input: 13407, output: 140, cacheRead: 0, cacheWrite: 0 },
  });
  assert.deepEqual(unpriced, []);
  // Each model at its own price on the run's date (2026-12-23, Gemini 3.8 Flash at half price): flash-lite
  // 2470 × $0.30 + 33 × $2.50, flash 10937 × $0.75 + 107 × $3.75, per million.
  assert.ok(Math.abs(costUsd - 0.0094275) < 1e-9, `cost ${costUsd}`);
});

test("reads a failed Gemini run's error", () => {
  const run = readGemini(fixture('gemini-execution-error.json'));
  assert.match(run.error, /^\[API Error: models\/gemini-no-such-model is not found/);
  assert.equal(run.model, 'gemini-no-such-model');
  assert.equal(run.costUsd, 0);
  assert.deepEqual(run.unpriced, [], 'no tokens were spent, so there was nothing to price');
});

test("falls back to the last error event when the result carries no message, and counts each reply as a turn", () => {
  const run = readGemini([
    { type: 'init', model: 'gemini-3.1-pro-preview' },
    { type: 'message', role: 'assistant', content: 'a', delta: true },
    { type: 'message', role: 'assistant', content: 'b', delta: true },
    { type: 'tool_use', tool_name: 'read_file' },
    { type: 'tool_result', status: 'success' },
    { type: 'message', role: 'assistant', content: 'c', delta: true },
    { type: 'error', message: 'Quota exceeded' },
    { type: 'result', status: 'error' },
  ]);
  assert.equal(run.error, 'Quota exceeded');
  assert.equal(run.turns, 2);
  assert.deepEqual(run.tokens, { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
});

test('a Gemini stream without a result is not reported', () => {
  assert.throws(() => readGemini([{ type: 'init', model: 'gemini-3.8-flash' }]), /no result message/);
  assert.match(usageOutput([{ type: 'init', model: 'gemini-3.8-flash' }]), /::warning::.*no result message/);
});

test('geminiCost prices uncached input, cached input and output, longest prefix first', () => {
  // gemini-3.1-pro: 1M × $2 + 0.5M × $0.20 + 0.1M × $12 = 2 + 0.1 + 1.2
  assert.equal(geminiCost('gemini-3.1-pro-preview', { input: 1e6, cacheRead: 5e5, output: 1e5 }), 3.3);
  // gemini-3.1-flash-lite, not a shorter key: 1M × $0.25
  assert.equal(geminiCost('gemini-3.1-flash-lite', { input: 1e6, cacheRead: 0, output: 0 }), 0.25);
  assert.equal(geminiCost('gemini-9-unknown', { input: 1, cacheRead: 0, output: 0 }), null);
});

test('geminiCost takes the price of the period the run is in', () => {
  const tokens = { input: 1e6, cacheRead: 1e6, output: 1e6 };
  // Gemini 3.8 Flash is at half price through 2026-12-31: $0.75 + $0.075 + $3.75, then $1.50 + $0.15 + $7.50.
  assert.equal(geminiCost('gemini-3.8-flash', tokens, new Date('2026-12-31T23:59:59Z')), 4.575);
  assert.equal(geminiCost('gemini-3.8-flash', tokens, new Date('2027-01-01T00:00:00Z')), 9.15);
  assert.equal(geminiCost('gemini-3.6-flash', tokens, '2027-03-01T00:00:00Z'), 9.15);
});

test('prices the models the flash and pro aliases route to, and the older ones still served', () => {
  const tokens = { input: 1e6, cacheRead: 0, output: 1e6 };
  // The live smoke test on 2026-12-23: gemini-flash-latest ran as gemini-3-flash-preview.
  assert.equal(geminiCost('gemini-3-flash-preview', tokens), 3.5);
  assert.equal(geminiCost('gemini-2.5-flash-lite', tokens), 0.5);
  assert.equal(geminiCost('gemini-helium', tokens), 9);
  assert.equal(geminiCost('gemini-4-hydrogen', tokens), 9);
});

test("logs a Gemini run's cost, model and billing", () => {
  assert.match(usageOutput(fixture('gemini-execution.json')), /^\[Usage\] bolt build: \$0\.01, 1 turns, gemini-3\.8-flash, api$/);
});

test('logs which model had no price, so a $0.00 is explained', () => {
  const messages = fixture('gemini-execution.json');
  const result = messages.at(-1);
  result.stats.models = { 'gemini-9-ultra': result.stats.models['gemini-3.8-flash'] };
  assert.match(usageOutput(messages), /\$0\.00, no price for gemini-9-ultra, 1 turns, gemini-9-ultra, api/);
});

test('a Claude stream still reads as Claude', () => {
  const run = readClaude([
    { type: 'system', subtype: 'init', model: 'claude-opus-5-5', apiKeySource: 'none' },
    { type: 'result', total_cost_usd: 0.37, num_turns: 9, duration_ms: 1000, usage: { input_tokens: 5 } },
  ]);
  assert.equal(run.billing, 'subscription');
  assert.equal(run.costUsd, 0.37);
  assert.equal(run.tokens.input, 5);
  assert.match(usageLine({ apiKeySource: 'none' }), /\$0\.37, 9 turns, claude-opus-5-5, subscription/);
});
