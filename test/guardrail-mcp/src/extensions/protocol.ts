/**
 * The extension contract. An extension is any MCP server that the core can call for a risk signal.
 * Every signal tool returns JSON (as text content) with at least `{ level, reasons, demo }`.
 * Extensions are read-only: they never sign, trade or hold keys. Only the core can act.
 *
 * News extension:    get_news({ scope? }) → headlines; news_signal() → NewsSignal
 * Trading extension: market_signal() → VolatilitySignal; quote({ side, amountIn }) → Quote (raw amounts as strings)
 */
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';

export const jsonResult = (value: unknown): CallToolResult => ({
  content: [{ type: 'text', text: JSON.stringify(value, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)) }],
});

export const errorResult = (error: unknown): CallToolResult => ({
  isError: true,
  content: [{ type: 'text', text: `error: ${(error as Error).message}` }],
});

export async function serve(fn: () => Promise<unknown>): Promise<CallToolResult> {
  try {
    return jsonResult(await fn());
  } catch (error) {
    return errorResult(error);
  }
}
