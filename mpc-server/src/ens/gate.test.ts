import type { Address, TransactionSerializable } from 'viem';
import { describe, expect, it } from 'vitest';

import {
  createEnsGate,
  ENS_GATE_TTL_MS,
  shareFingerprint,
  type AgentRecordReader,
  type AgentRecords,
} from '#src/ens/gate.ts';

const NAME = '3f2a9c1e.mcp.alice.carnival.eth';
const WALLET: Address = '0x1111111111111111111111111111111111111111';
const VAULT: Address = '0x3333333333333333333333333333333333333333';
const OTHER: Address = '0x4444444444444444444444444444444444444444';
const SHARE = new Uint8Array([1, 2, 3]);

function tx(to: Address = VAULT): TransactionSerializable {
  return { type: 'eip1559', chainId: 296, to, value: 0n };
}

function records(overrides: Partial<AgentRecords> = {}): AgentRecords {
  return { address: WALLET, vault: VAULT, paused: null, serverShare: null, ...overrides };
}

function readerOf(current: () => AgentRecords | Error): AgentRecordReader & { reads: number } {
  const reader = {
    reads: 0,
    async read() {
      reader.reads += 1;
      const value = current();
      if (value instanceof Error) {
        throw value;
      }
      return value;
    },
  };
  return reader;
}

function check(recordsNow: AgentRecords | Error, transaction = tx()) {
  const gate = createEnsGate(
    readerOf(() => recordsNow),
    () => 0,
  );
  return gate.check({ name: NAME, wallet: WALLET, transaction, serverShare: SHARE });
}

describe('createEnsGate', () => {
  it('allows a transaction to the declared vault while the name resolves to the wallet', async () => {
    expect(await check(records())).toEqual({ allowed: true });
  });

  it('allows when the committed server share fingerprint matches', async () => {
    expect(await check(records({ serverShare: shareFingerprint(SHARE) }))).toEqual({
      allowed: true,
    });
  });

  it('fails closed when the records cannot be read', async () => {
    expect(await check(new Error('rpc down'))).toEqual({ allowed: false, code: 'ens_unreadable' });
  });

  it('refuses when the name no longer resolves to the wallet', async () => {
    expect(await check(records({ address: OTHER }))).toEqual({
      allowed: false,
      code: 'ens_name_mismatch',
    });
    expect(await check(records({ address: null }))).toEqual({
      allowed: false,
      code: 'ens_name_mismatch',
    });
  });

  it('refuses while the name is paused', async () => {
    expect(await check(records({ paused: 'true' }))).toEqual({
      allowed: false,
      code: 'ens_paused',
    });
    expect(await check(records({ paused: ' TRUE ' }))).toEqual({
      allowed: false,
      code: 'ens_paused',
    });
    expect(await check(records({ paused: 'false' }))).toEqual({ allowed: true });
  });

  it('refuses a transaction that does not go to the declared vault', async () => {
    expect(await check(records(), tx(OTHER))).toEqual({
      allowed: false,
      code: 'ens_vault_mismatch',
    });
    expect(await check(records(), { type: 'eip1559', chainId: 296, value: 0n })).toEqual({
      allowed: false,
      code: 'ens_vault_mismatch',
    });
    expect(await check(records({ vault: null }))).toEqual({
      allowed: false,
      code: 'ens_vault_mismatch',
    });
    expect(await check(records({ vault: 'not-an-address' }))).toEqual({
      allowed: false,
      code: 'ens_vault_mismatch',
    });
  });

  it('refuses when the server share differs from the committed fingerprint', async () => {
    expect(await check(records({ serverShare: 'sha256:00' }))).toEqual({
      allowed: false,
      code: 'ens_share_mismatch',
    });
  });

  it('reuses a read within the TTL and reads again after it', async () => {
    let now = 0;
    let current = records();
    const reader = readerOf(() => current);
    const gate = createEnsGate(reader, () => now);
    const input = { name: NAME, wallet: WALLET, transaction: tx(), serverShare: SHARE };

    await gate.check(input);
    current = records({ paused: 'true' });
    now = ENS_GATE_TTL_MS - 1;
    expect(await gate.check(input)).toEqual({ allowed: true });
    expect(reader.reads).toBe(1);

    now = ENS_GATE_TTL_MS;
    expect(await gate.check(input)).toEqual({ allowed: false, code: 'ens_paused' });
    expect(reader.reads).toBe(2);
  });

  it('does not cache a failed read', async () => {
    let current: AgentRecords | Error = new Error('rpc down');
    const reader = readerOf(() => current);
    const gate = createEnsGate(reader, () => 0);
    const input = { name: NAME, wallet: WALLET, transaction: tx(), serverShare: SHARE };

    expect(await gate.check(input)).toEqual({ allowed: false, code: 'ens_unreadable' });
    current = records();
    expect(await gate.check(input)).toEqual({ allowed: true });
  });
});

describe('shareFingerprint', () => {
  it('is the tagged SHA-256 of the share bytes', () => {
    expect(shareFingerprint(new Uint8Array())).toBe(
      'sha256:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
  });
});
