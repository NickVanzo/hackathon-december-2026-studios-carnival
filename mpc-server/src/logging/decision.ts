import { z } from 'zod';

import { MAX_LOG_MESSAGE_BYTES } from '#src/constants.ts';
import type { WalletRecord } from '#src/wallets/store.ts';

const ENVELOPE_VERSION = 1;
const AMOUNT_PATTERN = /^(0|[1-9]\d*)(\.\d+)?$/;
const TX_HASH_PATTERN = /^0x[0-9a-fA-F]{64}$/;

export const decisionSchema = z.strictObject({
  ts: z.iso.datetime(),
  level: z.enum(['GREEN', 'AMBER', 'RED']),
  reasons: z.array(z.string().min(1).max(200)).max(10),
  action: z.enum(['swap', 'blocked']),
  side: z.enum(['HBAR->USDC', 'USDC->HBAR']),
  amountIn: z.string().max(40).regex(AMOUNT_PATTERN),
  txHash: z.string().regex(TX_HASH_PATTERN).nullable(),
  demo: z.boolean(),
});

export type Decision = z.output<typeof decisionSchema>;

/** Thrown when a decision's log envelope would not fit in one HCS message. */
export class TooLargeError extends Error {
  constructor(bytes: number) {
    super(
      `decision log envelope is ${String(bytes)} bytes; the limit is ${String(MAX_LOG_MESSAGE_BYTES)}`,
    );
    this.name = 'TooLargeError';
  }
}

/**
 * Serialises a decision with the wallet it belongs to, for publication as one HCS message.
 *
 * @param wallet - The wallet that made the decision.
 * @param decision - A decision that has passed `decisionSchema`.
 * @param receivedAt - The time the server received the decision.
 * @returns The JSON envelope.
 * @throws {TooLargeError} When the UTF-8 envelope exceeds `MAX_LOG_MESSAGE_BYTES`.
 */
export function buildLogEnvelope(
  wallet: WalletRecord,
  decision: Decision,
  receivedAt: Date,
): string {
  const envelope = JSON.stringify({
    v: ENVELOPE_VERSION,
    walletId: wallet.id,
    wallet: wallet.address,
    receivedAt: receivedAt.toISOString(),
    decision,
  });
  const bytes = Buffer.byteLength(envelope, 'utf8');
  if (bytes > MAX_LOG_MESSAGE_BYTES) {
    throw new TooLargeError(bytes);
  }
  return envelope;
}
