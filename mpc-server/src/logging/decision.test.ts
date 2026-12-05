import { describe, expect, it } from 'vitest';

import {
  buildLogEnvelope,
  decisionSchema,
  TooLargeError,
  type Decision,
} from '#src/logging/decision.ts';
import type { WalletRecord } from '#src/wallets/store.ts';

const VALID_DECISION = {
  ts: '2026-12-05T12:00:00.000Z',
  level: 'AMBER',
  reasons: ['severe headline about Hedera', 'volatility above 3%'],
  action: 'blocked',
  side: 'HBAR->USDC',
  amountIn: '200.5',
  txHash: null,
  demo: true,
};

const WALLET: WalletRecord = {
  id: '3f2b8f0e-6d1a-4c55-9b7e-1a2b3c4d5e6f',
  ownerAddress: '0x1111111111111111111111111111111111111111',
  address: '0x2222222222222222222222222222222222222222',
  publicKey: '0x04',
  apiKeyHash: 'ab'.repeat(32),
  createdAt: '2026-12-05T11:00:00.000Z',
};

function decisionWith(overrides: Record<string, unknown>): unknown {
  return { ...VALID_DECISION, ...overrides };
}

describe('decisionSchema', () => {
  it('accepts a valid decision', () => {
    expect(decisionSchema.safeParse(VALID_DECISION).success).toBe(true);
  });

  it('rejects a level outside GREEN, AMBER and RED', () => {
    expect(decisionSchema.safeParse(decisionWith({ level: 'PURPLE' })).success).toBe(false);
  });

  it('rejects more than 10 reasons', () => {
    const reasons = Array.from({ length: 11 }, (_, index) => `reason ${String(index)}`);

    expect(decisionSchema.safeParse(decisionWith({ reasons })).success).toBe(false);
  });

  it('rejects a transaction hash that is not 0x plus 64 hex characters', () => {
    expect(decisionSchema.safeParse(decisionWith({ txHash: '0x12' })).success).toBe(false);
  });

  it('rejects an unknown field', () => {
    expect(decisionSchema.safeParse(decisionWith({ operator: '0.0.12345' })).success).toBe(false);
  });
});

describe('buildLogEnvelope', () => {
  const decision: Decision = decisionSchema.parse(VALID_DECISION);
  const receivedAt = new Date('2026-12-05T12:00:01.000Z');

  it('returns JSON carrying the version, wallet id, address and decision', () => {
    const envelope = JSON.parse(buildLogEnvelope(WALLET, decision, receivedAt)) as Record<
      string,
      unknown
    >;

    expect(envelope).toEqual({
      v: 1,
      walletId: WALLET.id,
      wallet: WALLET.address,
      receivedAt: '2026-12-05T12:00:01.000Z',
      decision: VALID_DECISION,
    });
  });

  it('throws TooLargeError when the envelope exceeds the HCS message limit', () => {
    const big: Decision = decisionSchema.parse(
      decisionWith({ reasons: Array.from({ length: 10 }, () => 'x'.repeat(200)) }),
    );

    expect(() => buildLogEnvelope(WALLET, big, receivedAt)).toThrow(TooLargeError);
  });
});
