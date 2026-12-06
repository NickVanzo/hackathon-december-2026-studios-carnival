// News extension MCP: RSS headlines scored against severe-event keywords. Read-only.
// Runs standalone (any MCP client) or as a child of the guardrail core.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

import { newsSignal } from '../../news/score.ts';
import { serve } from '../protocol.ts';

const server = new McpServer({ name: 'guardrail-news', version: '0.1.3' });

server.registerTool(
  'news_signal',
  {
    description: 'News risk level (GREEN/AMBER/RED) from the last hours of Hedera and market-wide headlines, with reasons.',
    annotations: { readOnlyHint: true },
  },
  () => serve(newsSignal),
);

server.registerTool(
  'get_news',
  {
    description: 'Recent Hedera and market-wide crypto headlines, each scored against severe-event keywords.',
    inputSchema: { scope: z.enum(['hedera', 'market']).optional() },
    annotations: { readOnlyHint: true },
  },
  ({ scope }) =>
    serve(async () => {
      const news = await newsSignal();
      const headlines = news.headlines.filter((h) => !scope || (scope === 'hedera' ? h.aboutHedera : !h.aboutHedera));
      return { ...news, count: headlines.length, headlines: headlines.slice(0, 25) };
    }),
);

await server.connect(new StdioServerTransport());
console.error('guardrail-news extension running on stdio');
