import { describe, expect, it } from 'vitest';

import { MAX_SESSIONS_PER_WALLET, SESSION_TTL_MS } from '#src/constants.ts';
import { parseTransaction } from '#src/transactions.ts';
import { SignSessionStore, type SessionState } from '#src/signing/sessions.ts';

const WALLET_A = '6f1c2a3e-4b5d-4e6f-8a7b-9c0d1e2f3a4b';
const WALLET_B = '7a2d3b4f-5c6e-4f70-9b8c-0d1e2f3a4b5c';
const TX_JSON = {
  type: 'eip1559',
  chainId: 296,
  nonce: 0,
  to: '0x000000000000000000000000000000000000dEaD',
  value: '1',
  gas: '21000',
  maxFeePerGas: '1000000000',
  maxPriorityFeePerGas: '1',
};

function stateFor(walletId: string): SessionState {
  return {
    walletId,
    address: '0x000000000000000000000000000000000000dEaD',
    digest: `0x${'ab'.repeat(32)}`,
    transaction: parseTransaction(TX_JSON),
    stage: 'awaiting_presign',
    session: new Uint8Array([1, 2, 3]),
  };
}

describe('SignSessionStore', () => {
  it('returns a created session once and then nothing until it is put back', () => {
    const store = new SignSessionStore(() => 0);
    const id = store.create(stateFor(WALLET_A));
    expect(id).not.toBeNull();

    const taken = store.take(String(id), WALLET_A);
    expect(taken?.walletId).toBe(WALLET_A);
    expect(store.take(String(id), WALLET_A)).toBeNull();

    store.put(String(id), { ...stateFor(WALLET_A), stage: 'awaiting_finalize' });
    expect(store.take(String(id))?.stage).toBe('awaiting_finalize');
  });

  it('returns null for a session that belongs to another wallet, and keeps it for its owner', () => {
    const store = new SignSessionStore(() => 0);
    const id = String(store.create(stateFor(WALLET_A)));

    expect(store.take(id, WALLET_B)).toBeNull();
    expect(store.take(id, WALLET_A)?.walletId).toBe(WALLET_A);
  });

  it('returns null for an unknown session id', () => {
    const store = new SignSessionStore(() => 0);
    expect(store.take('00000000-0000-4000-8000-000000000000')).toBeNull();
  });

  it('expires a session 60 000 ms after creation, even when it was put back in between', () => {
    let now = 1_000;
    const store = new SignSessionStore(() => now);
    const id = String(store.create(stateFor(WALLET_A)));
    now += SESSION_TTL_MS - 1;
    const taken = store.take(id);
    store.put(id, stateFor(WALLET_A));

    now += 2;
    expect(taken).not.toBeNull();
    expect(store.take(id)).toBeNull();
  });

  it('keeps a session that is still inside its TTL', () => {
    let now = 0;
    const store = new SignSessionStore(() => now);
    const id = String(store.create(stateFor(WALLET_A)));
    now += SESSION_TTL_MS - 1;
    expect(store.take(id)).not.toBeNull();
  });

  it('refuses the sixth live session for one wallet but still allows another wallet', () => {
    const store = new SignSessionStore(() => 0);
    for (let i = 0; i < MAX_SESSIONS_PER_WALLET; i += 1) {
      expect(store.create(stateFor(WALLET_A))).not.toBeNull();
    }
    expect(store.canCreate(WALLET_A)).toBe(false);
    expect(store.create(stateFor(WALLET_A))).toBeNull();
    expect(store.canCreate(WALLET_B)).toBe(true);
    expect(store.create(stateFor(WALLET_B))).not.toBeNull();
  });

  it('frees cap slots once sessions expire', () => {
    let now = 0;
    const store = new SignSessionStore(() => now);
    for (let i = 0; i < MAX_SESSIONS_PER_WALLET; i += 1) {
      store.create(stateFor(WALLET_A));
    }
    now += SESSION_TTL_MS + 1;
    expect(store.create(stateFor(WALLET_A))).not.toBeNull();
  });
});
