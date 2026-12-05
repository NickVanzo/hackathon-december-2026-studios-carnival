import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

import { config } from './config.ts';
import { closeExtensions } from './core/extensions.ts';
import { getNews, getRisk, quoteTrade, swap, vaultStatus } from './tools.ts';

/** Guardrail CORE: the only component that can act (vault, MPC signing, HCS log). News and Trading are extension MCPs it calls. */
const server = new McpServer({ name: 'guardrail', version: '0.1.0' });

const side = z.enum(['HBAR->USDC', 'USDC->HBAR']).describe('Trade direction. HBAR->USDC is an exit to the stablecoin.');
const amountIn = z.string().regex(/^\d+(\.\d+)?$/).describe('Amount of the input token, in human units (e.g. "200")');

async function run(fn: () => Promise<unknown>) {
  try {
    return { content: [{ type: 'text' as const, text: JSON.stringify(await fn(), null, 2) }] };
  } catch (error) {
    return { isError: true, content: [{ type: 'text' as const, text: `error: ${(error as Error).message}` }] };
  }
}

if (config.extensions.includes('news')) server.registerTool(
  'get_news',
  {
    description: 'Recent crypto and Hedera headlines, each scored against severe-event keywords, plus the resulting news risk level.',
    inputSchema: { scope: z.enum(['hedera', 'market']).optional().describe('Filter to Hedera-related or market-wide headlines') },
    annotations: { readOnlyHint: true },
  },
  ({ scope }) => run(() => getNews(scope)),
);

server.registerTool(
  'get_risk',
  {
    description:
      `Current risk level (GREEN/AMBER/RED) from the enabled extensions (${config.extensions.join(', ') || 'none: hard limits only'}), the reasons, and the soft limits it implies. Call this before trading.`,
    annotations: { readOnlyHint: true },
  },
  () => run(getRisk),
);

server.registerTool(
  'quote',
  {
    description: 'Quote an HBAR/USDC trade on SaucerSwap (Hedera testnet): expected output, price impact, and whether the soft guardrails would allow it.',
    inputSchema: { side, amountIn },
    annotations: { readOnlyHint: true },
  },
  ({ side, amountIn }) => run(() => quoteTrade(side, amountIn)),
);

server.registerTool(
  'swap',
  {
    description:
      'Execute an HBAR/USDC trade from the guarded vault. Soft guardrails run first; if blocked, the response says why and the max allowed size. The vault enforces hard limits on-chain.',
    inputSchema: {
      side,
      amountIn,
      maxSlippageBps: z.number().int().min(1).max(500).default(100).describe('Max slippage in basis points (100 = 1%)'),
    },
  },
  ({ side, amountIn, maxSlippageBps }) => run(() => swap(side, amountIn, maxSlippageBps)),
);

server.registerTool(
  'vault_status',
  {
    description: 'Vault balances, on-chain hard limits, today\'s remaining allowance, paused flag, and signer configuration.',
    annotations: { readOnlyHint: true },
  },
  () => run(vaultStatus),
);

const transport = new StdioServerTransport();
await server.connect(transport);
console.error(`guardrail core MCP running on stdio (extensions: ${config.extensions.join(', ') || 'none'})`);

// Stop the extension child processes when the client goes away.
let stopping = false;
async function shutdown(): Promise<void> {
  if (stopping) return;
  stopping = true;
  await closeExtensions().catch(() => {});
  process.exit(0);
}
transport.onclose = () => void shutdown();
process.stdin.on('close', () => void shutdown());
process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
