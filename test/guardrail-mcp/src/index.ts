#!/usr/bin/env -S npx tsx
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

import { getNews, getRisk, quoteTrade, swap, vaultStatus } from './tools.ts';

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

server.registerTool(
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
      'Current risk level (GREEN/AMBER/RED) from news and HBAR volatility, the reasons, and the soft limits it implies. Call this before trading.',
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

await server.connect(new StdioServerTransport());
console.error('guardrail MCP running on stdio');
