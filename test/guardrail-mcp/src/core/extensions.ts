/**
 * The core's MCP clients for its extensions. The core starts each extension as a child process
 * (or any command set in NEWS_MCP_COMMAND / TRADING_MCP_COMMAND) and calls its tools directly,
 * machine to machine: the level is computed by fixed rules, so a headline can't change the policy.
 * If an extension is down or returns something that is not a valid signal, the core fails closed (AMBER).
 */
import { fileURLToPath } from 'node:url';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { getDefaultEnvironment, StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

import { isLevel, type ExtensionName, type Side } from '../config.ts';
import type { NewsSignal } from '../news/score.ts';
import type { VolatilitySignal } from '../trading/market.ts';
import type { Quote } from '../trading/pool.ts';

/** From source (tsx) the extensions run as .ts files; from the npm package they are subcommands of the same CLI. */
const FROM_SOURCE = import.meta.url.endsWith('.ts');
const CALL_TIMEOUT_MS = 30_000;

function commandFor(name: ExtensionName): { command: string; args: string[] } {
  const override = process.env[name === 'news' ? 'NEWS_MCP_COMMAND' : 'TRADING_MCP_COMMAND'];
  if (override) {
    const [command, ...args] = override.split(' ').filter(Boolean);
    return { command: command!, args };
  }
  if (FROM_SOURCE) {
    return {
      command: fileURLToPath(new URL('../../node_modules/.bin/tsx', import.meta.url)),
      args: [fileURLToPath(new URL(`../extensions/${name}/server.ts`, import.meta.url))],
    };
  }
  // Bundled: this chunk sits next to dist/cli.js, which runs `cli.js news` / `cli.js trading`.
  return { command: process.execPath, args: [fileURLToPath(new URL('./cli.js', import.meta.url)), name] };
}

/**
 * What an extension process may see. Extensions are read-only and get no secrets: not the shares
 * file path, not the signer URL, nothing else from the agent's environment.
 */
const EXTENSION_ENV = [
  'DEMO_SCENARIO', 'HEDERA_RPC', 'CACHE_TTL_MS',
  'NEWS_WINDOW_HOURS', 'MARKET_SEVERE_FOR_AMBER', 'VOL_AMBER_PCT', 'VOL_RED_PCT', 'IMPACT_AMBER_PCT', 'IMPACT_RED_PCT',
  'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'http_proxy', 'https_proxy', 'no_proxy', 'NODE_EXTRA_CA_CERTS',
];

export function extensionEnv(source: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const env = getDefaultEnvironment();
  for (const key of EXTENSION_ENV) {
    const value = source[key];
    if (value !== undefined) env[key] = value;
  }
  return env;
}

/** Throws unless `value` has the fields every signal must have: a known level, text reasons and a demo flag. */
export function assertSignal(name: string, value: unknown): void {
  const v = value as { level?: unknown; reasons?: unknown; demo?: unknown } | null;
  const ok =
    typeof v === 'object' && v !== null && isLevel(v.level) &&
    Array.isArray(v.reasons) && v.reasons.every((r) => typeof r === 'string') && typeof v.demo === 'boolean';
  if (!ok) throw new Error(`${name} returned an invalid signal`);
}

/** Throws unless `value` is a usable quote: a known impact level and raw amounts that are whole numbers. */
export function assertQuote(value: unknown): void {
  const v = value as { impactLevel?: unknown; impactReason?: unknown; amountInRaw?: unknown; amountOutRaw?: unknown } | null;
  const whole = (x: unknown) => typeof x === 'string' && /^\d+$/.test(x);
  const ok = typeof v === 'object' && v !== null && isLevel(v.impactLevel) && typeof v.impactReason === 'string' && whole(v.amountInRaw) && whole(v.amountOutRaw);
  if (!ok) throw new Error('trading extension returned an invalid quote');
}

const clients = new Map<ExtensionName, Promise<Client>>();

function connect(name: ExtensionName): Promise<Client> {
  let client = clients.get(name);
  if (!client) {
    client = (async () => {
      const { command, args } = commandFor(name);
      const transport = new StdioClientTransport({ command, args, env: extensionEnv(), stderr: 'inherit' });
      const c = new Client({ name: 'guardrail-core', version: '0.1.5' });
      await c.connect(transport);
      transport.onclose = () => clients.delete(name);
      return c;
    })();
    client.catch(() => clients.delete(name));
    clients.set(name, client);
  }
  return client;
}

async function call<T>(name: ExtensionName, tool: string, args: Record<string, unknown> = {}): Promise<T> {
  const client = await connect(name);
  const result = await client.callTool({ name: tool, arguments: args }, undefined, { timeout: CALL_TIMEOUT_MS });
  const first = (result.content as { type: string; text?: string }[] | undefined)?.[0];
  const text = first?.type === 'text' ? first.text ?? '' : '';
  if (result.isError) throw new Error(`${name} extension: ${text}`);
  return JSON.parse(text) as T;
}

/** Fail closed: an unreachable extension makes its signal AMBER instead of silently GREEN. */
function unavailable(name: ExtensionName, error: unknown) {
  return { level: 'AMBER' as const, reasons: [`${name} extension unavailable (${(error as Error).message}), failing closed`], demo: false };
}

export async function newsSignal(): Promise<NewsSignal> {
  try {
    const signal = await call<NewsSignal>('news', 'news_signal');
    assertSignal('news extension', signal);
    return signal;
  } catch (error) {
    return { ...unavailable('news', error), windowHours: 0, headlines: [], failedFeeds: ['news extension'] };
  }
}

export async function getNews(scope?: 'hedera' | 'market'): Promise<NewsSignal & { count: number }> {
  const news = await call<NewsSignal & { count: number }>('news', 'get_news', scope ? { scope } : {});
  assertSignal('news extension', news);
  return news;
}

export async function marketSignal(): Promise<VolatilitySignal> {
  try {
    const signal = await call<VolatilitySignal>('trading', 'market_signal');
    assertSignal('trading extension', signal);
    return signal;
  } catch (error) {
    return {
      ...unavailable('trading', error),
      priceUsd: null,
      priceChange: { m5: null, h1: null, h6: null, h24: null },
      liquidityUsd: null,
      source: 'trading extension',
    };
  }
}

/** Quotes are needed to size and encode a trade, so a failed quote is an error, not a guess. */
export async function quote(side: Side, amountIn: string): Promise<Quote> {
  const q = await call<Omit<Quote, 'amountInRaw' | 'amountOutRaw'> & { amountInRaw: string; amountOutRaw: string }>(
    'trading',
    'quote',
    { side, amountIn },
  );
  assertQuote(q);
  return { ...q, amountInRaw: BigInt(q.amountInRaw), amountOutRaw: BigInt(q.amountOutRaw) };
}

export async function closeExtensions(): Promise<void> {
  await Promise.all([...clients.values()].map(async (c) => (await c.catch(() => null))?.close()));
  clients.clear();
}
