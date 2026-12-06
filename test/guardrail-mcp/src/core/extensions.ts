/**
 * The core's MCP clients for its extensions. The core starts each extension as a child process
 * (or any command set in NEWS_MCP_COMMAND / TRADING_MCP_COMMAND) and calls its tools directly,
 * machine to machine: signals never pass through the LLM, so a headline can't inject instructions.
 * If an extension is down or returns garbage, the core fails closed (AMBER).
 */
import { fileURLToPath } from 'node:url';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

import type { ExtensionName, Side } from '../config.ts';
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

const clients = new Map<ExtensionName, Promise<Client>>();

function connect(name: ExtensionName): Promise<Client> {
  let client = clients.get(name);
  if (!client) {
    client = (async () => {
      const { command, args } = commandFor(name);
      // Pass the full environment: extensions need DEMO_SCENARIO, thresholds, HEDERA_RPC...
      const env = Object.fromEntries(Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined));
      const transport = new StdioClientTransport({ command, args, env, stderr: 'inherit' });
      const c = new Client({ name: 'guardrail-core', version: '0.1.3' });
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
    return await call<NewsSignal>('news', 'news_signal');
  } catch (error) {
    return { ...unavailable('news', error), windowHours: 0, headlines: [], failedFeeds: ['news extension'] };
  }
}

export function getNews(scope?: 'hedera' | 'market'): Promise<NewsSignal & { count: number }> {
  return call('news', 'get_news', scope ? { scope } : {});
}

export async function marketSignal(): Promise<VolatilitySignal> {
  try {
    return await call<VolatilitySignal>('trading', 'market_signal');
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
  return { ...q, amountInRaw: BigInt(q.amountInRaw), amountOutRaw: BigInt(q.amountOutRaw) };
}

export async function closeExtensions(): Promise<void> {
  await Promise.all([...clients.values()].map(async (c) => (await c.catch(() => null))?.close()));
  clients.clear();
}
