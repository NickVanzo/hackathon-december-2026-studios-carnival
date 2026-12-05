import { appendFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';

import { config } from './config.ts';

/** Appends one decision to the local JSONL log. Never writes to stdout (stdout is the MCP channel). */
export async function logDecision(entry: Record<string, unknown>): Promise<void> {
  const line = JSON.stringify({ ts: new Date().toISOString(), demo: Boolean(config.demoScenario), ...entry });
  try {
    await mkdir(dirname(config.logFile), { recursive: true });
    await appendFile(config.logFile, line + '\n');
  } catch (error) {
    console.error('guardrail: could not write decision log:', error);
  }
}
