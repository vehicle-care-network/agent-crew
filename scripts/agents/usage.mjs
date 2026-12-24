/**
 * Sends one Claude or Gemini run's cost and tokens to Agent HQ's Spend view. Reads an execution file: a
 * JSON array of the run's stream-json events (claude-code-action's `execution_file` output, or what
 * run_claude and run_gemini gather with `jq -s`). Claude's stream opens with `{type:"system",
 * subtype:"init"}` and ends with a result carrying `total_cost_usd`; Gemini's opens with a top-level
 * `{type:"init"}` and ends with a result whose `stats` carry tokens but no cost, so the cost comes from
 * GEMINI_PRICES. Never fails the job: usage is bookkeeping.
 *
 *   node .crew/scripts/agents/usage.mjs <execution_file> <agent> <task> [missionId] [pr]
 *
 * Without AGENT_HQ_URL it only prints the line to the run's log.
 *
 * Env: AGENT_HQ_URL, ACTIONS_ID_TOKEN_REQUEST_URL/TOKEN (the job needs `permissions: id-token: write`),
 * AGENT_RUN_EFFORT (the `--effort` run_claude gave Claude, if any).
 */
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const lastResult = (messages) => {
  const result = [...messages].reverse().find((m) => m.type === 'result');
  if (!result) throw new Error('The execution file has no result message');
  return result;
};

/** The run's fields from a Claude stream. */
export function readClaude(messages) {
  const result = lastResult(messages);
  const init = messages.find((m) => m.type === 'system' && m.subtype === 'init');
  const u = result.usage ?? {};
  return {
    model: init?.model ?? 'unknown',
    // Claude's init message doesn't report the effort level today, so the one run_claude passed is the record.
    effort: init?.effort || process.env.AGENT_RUN_EFFORT || undefined,
    // Who paid: `none` means Claude signed in with the subscription token (CLAUDE_CODE_OAUTH_TOKEN), so the
    // cost below is only the API-price equivalent; anything else is an API key.
    billing: init?.apiKeySource === 'none' ? 'subscription' : init?.apiKeySource ? 'api' : undefined,
    // Claude's own error when the run failed, e.g. "401 OAuth access token is invalid". HQ tracks sign-in health from it.
    error: result.is_error ? String(result.result || result.error || result.subtype || 'failed').slice(0, 500) : null,
    costUsd: result.total_cost_usd ?? 0,
    turns: result.num_turns ?? 0,
    durationMs: result.duration_ms ?? 0,
    tokens: { input: u.input_tokens ?? 0, output: u.output_tokens ?? 0, cacheRead: u.cache_read_input_tokens ?? 0, cacheWrite: u.cache_creation_input_tokens ?? 0 },
  };
}

/**
 * Gemini API Standard paid-tier prices, USD per million tokens, keyed by model name prefix (the longest
 * matching prefix wins). Read from Google's pricing page (https://ai.google.dev/gemini-api/docs/pricing, now
 * served at https://aistudio.google.com/docs/pricing) on 2026-12-23. Where a model is tiered by prompt size, this
 * is the rate for prompts up to 200k tokens: the CLI's stats are per session, so the >200k tier can't be told
 * apart. A model whose price changes on a date has a list of periods, each with the date it ends (`until`,
 * exclusive) but the last: Gemini 3.6/3.8 Flash are at half price through 2026-12-31. `gemini-flash-latest` and
 * `gemini-pro-latest` are aliases: the CLI's stats name the model they routed to, and that is what is priced.
 */
export const GEMINI_PRICES = {
  'gemini-4-carbon': { input: 4, cachedInput: 0.2, output: 20 },
  'gemini-4-neon': { input: 3, cachedInput: 0.15, output: 15 },
  'gemini-4-hydrogen': { input: 1.5, cachedInput: 0.075, output: 7.5 },
  'gemini-helium': { input: 1.5, cachedInput: 0.075, output: 7.5 },
  'gemini-3.8-flash': [
    { until: '2027-01-01', input: 0.75, cachedInput: 0.075, output: 3.75 },
    { input: 1.5, cachedInput: 0.15, output: 7.5 },
  ],
  'gemini-3.6-flash': [
    { until: '2027-01-01', input: 0.75, cachedInput: 0.075, output: 3.75 },
    { input: 1.5, cachedInput: 0.15, output: 7.5 },
  ],
  'gemini-3.5-flash-lite': { input: 0.3, cachedInput: 0.03, output: 2.5 },
  'gemini-3.1-pro': { input: 2, cachedInput: 0.2, output: 12 },
  'gemini-3.1-flash-lite': { input: 0.25, cachedInput: 0.025, output: 1.5 },
  'gemini-3-flash-preview': { input: 0.5, cachedInput: 0.05, output: 3 },
  'gemini-2.5-flash-lite': { input: 0.1, cachedInput: 0.01, output: 0.4 },
};

/**
 * What `tokens` ({ input: uncached, cacheRead, output }) cost on `model` at the time `at` (the run's, so a run is
 * priced as it was billed), or null when it has no price.
 */
export function geminiCost(model, tokens, at = new Date()) {
  const key = Object.keys(GEMINI_PRICES)
    .filter((prefix) => model.startsWith(prefix))
    .sort((a, b) => b.length - a.length)[0];
  if (!key) return null;
  const entry = GEMINI_PRICES[key];
  const when = (at instanceof Date ? at : new Date(at)).getTime();
  const p = Array.isArray(entry) ? (entry.find((e) => !e.until || when < Date.parse(e.until)) ?? entry.at(-1)) : entry;
  return (tokens.input * p.input + tokens.cacheRead * p.cachedInput + tokens.output * p.output) / 1e6;
}

// One model's tokens from Gemini's stats; `input` is uncached, as Claude's input_tokens is.
const geminiTokens = (s = {}) => ({
  input: s.input ?? Math.max((s.input_tokens ?? 0) - (s.cached ?? 0), 0),
  output: s.output_tokens ?? 0,
  cacheRead: s.cached ?? 0,
  cacheWrite: 0,
});

/** The run's fields from a Gemini stream, plus `unpriced`: the models that used tokens but have no price. */
export function readGemini(messages) {
  const result = lastResult(messages);
  const init = messages.find((m) => m.type === 'init');
  const stats = result.stats ?? {};
  // With `--model auto` the CLI routes each request; stats.models says which models ran, and how much.
  const used = Object.entries(stats.models ?? {}).filter(([, s]) => (s.total_tokens ?? 0) > 0);
  let model = init?.model ?? 'unknown';
  if (model === 'auto' && used.length) model = used.toSorted(([, a], [, b]) => b.total_tokens - a.total_tokens)[0][0];
  const perModel = used.length ? used : [[model, stats]];
  // Priced at the time the run ended, as Google billed it; a stream without times is priced now.
  const stamp = Date.parse(result.timestamp ?? init?.timestamp ?? '');
  const at = Number.isNaN(stamp) ? new Date() : new Date(stamp);
  let costUsd = 0;
  const unpriced = [];
  for (const [name, s] of perModel) {
    const cost = geminiCost(name, geminiTokens(s), at);
    if (cost === null) unpriced.push(name);
    else costUsd += cost;
  }
  // A turn is a run of assistant messages: the CLI streams one reply as several deltas, and a tool call ends it.
  const turns = messages.filter((m, i) => m.type === 'message' && m.role === 'assistant' && !(messages[i - 1]?.type === 'message' && messages[i - 1]?.role === 'assistant')).length;
  const lastError = messages.findLast((m) => m.type === 'error');
  return {
    model,
    effort: process.env.AGENT_RUN_EFFORT || undefined,
    // Gemini runs on a key (GEMINI_API_KEY): there is no subscription to bill.
    billing: 'api',
    error: result.status === 'error' ? String(result.error?.message || lastError?.message || 'failed').slice(0, 500) : null,
    costUsd,
    turns,
    durationMs: stats.duration_ms ?? 0,
    tokens: geminiTokens(stats),
    unpriced: (stats.input_tokens ?? 0) + (stats.output_tokens ?? 0) > 0 ? unpriced : [],
  };
}

async function main() {
  const [file, agent, task, missionId, pr] = process.argv.slice(2);
  const hq = (process.env.AGENT_HQ_URL || '').replace(/\/$/, '');
  try {
    if (!file || !existsSync(file)) throw new Error(`No execution file at "${file}"; the agent step didn't run`);
    const messages = JSON.parse(readFileSync(file, 'utf8'));
    const { unpriced = [], ...run } = messages.some((m) => m.type === 'init') ? readGemini(messages) : readClaude(messages);
    const body = {
      agent,
      task,
      missionId: missionId || null,
      pr: Number(pr) || null,
      ...run,
      // Whether this repo gave the run a subscription token (set by the workflow), to explain API use.
      hasSubscriptionToken: process.env.HAS_SUBSCRIPTION_TOKEN ? process.env.HAS_SUBSCRIPTION_TOKEN === 'true' : null,
    };
    console.log(
      `[Usage] ${agent} ${task}: $${body.costUsd.toFixed(2)}${unpriced.length ? `, no price for ${unpriced.join(', ')}` : ''}, ${body.turns} turns, ${body.model}${body.effort ? `, effort ${body.effort}` : ''}, ${body.billing ?? 'unknown billing'}${body.error ? `, failed: ${body.error}` : ''}`,
    );

    if (!hq) return; // no Agent HQ: the line above is the record

    const { ACTIONS_ID_TOKEN_REQUEST_URL: url, ACTIONS_ID_TOKEN_REQUEST_TOKEN: token } = process.env;
    if (!url || !token) throw new Error('No GitHub OIDC token; the job needs `permissions: id-token: write`');
    const idRes = await fetch(`${url}&audience=agent-hq`, { headers: { Authorization: `bearer ${token}` } });
    if (!idRes.ok) throw new Error(`GitHub refused an OIDC token (${idRes.status})`);
    const res = await fetch(`${hq}/api/agents/usage`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${(await idRes.json()).value}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`HQ answered ${res.status}: ${(await res.text()).slice(0, 200)}`);
  } catch (error) {
    console.log(`::warning::Couldn't report usage to Agent HQ: ${error instanceof Error ? error.message : error}`);
  }
}

// `.crew/` may be a link to the crew's checkout: compare real paths.
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) await main();
