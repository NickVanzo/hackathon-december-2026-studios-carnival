// Trading extension MCP: HBAR volatility (mainnet, DexScreener) and SaucerSwap V1 testnet quotes
// with price impact. Read-only: it never signs or sends transactions.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

import { volatilitySignal } from '../../trading/market.ts';
import { quote } from '../../trading/pool.ts';
import { serve } from '../protocol.ts';

const server = new McpServer({ name: 'guardrail-trading', version: '0.1.2' });

server.registerTool(
  'market_signal',
  {
    description: 'Volatility risk level (GREEN/AMBER/RED) from the mainnet HBAR 1h price move, with price and liquidity.',
    annotations: { readOnlyHint: true },
  },
  () => serve(volatilitySignal),
);

server.registerTool(
  'quote',
  {
    description: 'Quote an HBAR/USDC trade on SaucerSwap V1 (Hedera testnet) and rate its price impact (liquidity signal).',
    inputSchema: {
      side: z.enum(['HBAR->USDC', 'USDC->HBAR']),
      amountIn: z.string().regex(/^\d+(\.\d+)?$/),
    },
    annotations: { readOnlyHint: true },
  },
  ({ side, amountIn }) => serve(() => quote(side, amountIn)),
);

await server.connect(new StdioServerTransport());
console.error('guardrail-trading extension running on stdio');
