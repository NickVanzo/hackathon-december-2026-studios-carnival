#!/usr/bin/env node
/**
 * hedera-guardrail-mcp            the guardrail core MCP (starts the enabled extensions itself)
 * hedera-guardrail-mcp news       the News extension MCP on its own (read-only)
 * hedera-guardrail-mcp trading    the Trading extension MCP on its own (read-only)
 */
const command = process.argv[2] ?? 'core';

if (command === 'news') await import('./extensions/news/server.ts');
else if (command === 'trading') await import('./extensions/trading/server.ts');
else if (command === 'core') await import('./index.ts');
else {
  console.error('usage: hedera-guardrail-mcp [core|news|trading]');
  process.exit(1);
}
