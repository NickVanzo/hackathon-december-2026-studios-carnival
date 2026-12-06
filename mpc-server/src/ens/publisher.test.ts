import { decodeFunctionData, toHex } from 'viem';
import type { Address, Hex } from 'viem';
import { packetToBytes } from 'viem/ens';
import { describe, expect, it, vi } from 'vitest';

import { MPC_SCHEME, resolverAbi } from '#src/ens/names.ts';
import {
  createEnsPublisher,
  EnsPublishError,
  SerialQueue,
  type EnsChain,
  type PublishAgentInput,
  type VaultReader,
} from '#src/ens/publisher.ts';

const PARENT = 'carnival.eth';
const SIGNER_URL = 'https://signer.example';
const WALLET: Address = '0x1111111111111111111111111111111111111111';
const OWNER: Address = '0x2222222222222222222222222222222222222222';
const VAULT: Address = '0x3333333333333333333333333333333333333333';
const STRANGER: Address = '0x4444444444444444444444444444444444444444';
const TX_HASH: Hex = `0x${'ab'.repeat(32)}`;

const INPUT: PublishAgentInput = {
  walletId: '3f2a9c1e-7b4d-4e8f-9a0b-1c2d3e4f5a6b',
  wallet: WALLET,
  owner: OWNER,
  label: 'alice',
  extensions: 'news,trading',
  amberSizePct: 25,
  vault: VAULT,
  thresholds: { volRedPct: 12, newsWindowHours: 3 },
  paused: false,
  publicKey: `0x02${'cd'.repeat(32)}`,
  fingerprints: { server: 'sha256:aa', agent: 'sha256:bb', owner: 'sha256:cc' },
};
const AGENT_NAME = '3f2a9c1e.mcp.alice.carnival.eth';

type Deferred = { promise: Promise<'success' | 'reverted'>; resolve: () => void };

function deferred(): Deferred {
  let settle: ((status: 'success') => void) | undefined;
  const promise = new Promise<'success' | 'reverted'>((done) => {
    settle = done;
  });
  return { promise, resolve: () => settle?.('success') };
}

/** ENS with address records in a map. Each event is logged in order, so tests can check sequencing. */
function fakeEns(records: Record<string, Address> = {}) {
  const events: string[] = [];
  const sent: Hex[][] = [];
  const chain: EnsChain = {
    async resolveAddress(name) {
      events.push(`resolve ${name}`);
      return records[name] ?? null;
    },
    async sendMulticall(parent, calls) {
      expect(parent).toBe(PARENT);
      sent.push(calls);
      events.push(`send ${String(sent.length)}`);
      return TX_HASH;
    },
    async waitForReceipt() {
      events.push('receipt');
      return 'success';
    },
  };
  return { chain, events, sent };
}

function vaultWith(roles: { agent: Address; owner: Address } | null): VaultReader {
  return {
    async roles() {
      return roles;
    },
  };
}

const goodVault = vaultWith({ agent: WALLET, owner: OWNER });

function publisher(chain: EnsChain, vaults: VaultReader = goodVault) {
  return createEnsPublisher({ parent: PARENT, signerUrl: SIGNER_URL }, chain, vaults);
}

function decode(calls: Hex[] | undefined) {
  return (calls ?? []).map((data) => decodeFunctionData({ abi: resolverAbi, data }));
}

const dns = (name: string) => toHex(packetToBytes(name));

async function publishError(promise: Promise<unknown>): Promise<EnsPublishError> {
  const error = await promise.then(
    () => undefined,
    (thrown: unknown) => thrown,
  );
  if (!(error instanceof EnsPublishError)) {
    throw new Error('expected an EnsPublishError');
  }
  return error;
}

describe('createEnsPublisher', () => {
  it('claims an unset label and writes every record of the agent in one multicall', async () => {
    const ens = fakeEns();

    const result = await publisher(ens.chain).publishAgent(INPUT);

    expect(result).toEqual({ name: AGENT_NAME, txHash: TX_HASH });
    expect(ens.sent).toHaveLength(1);
    const calls = decode(ens.sent[0]);
    expect(calls[0]?.args).toEqual([dns('alice.carnival.eth'), 60n, OWNER.toLowerCase()]);
    expect(calls[1]?.args).toEqual([dns(AGENT_NAME), 60n, WALLET.toLowerCase()]);
    const texts = Object.fromEntries(
      calls
        .filter((call) => call.functionName === 'setText')
        .map((call) => [call.args[1], call.args[2]]),
    );
    expect(texts).toEqual({
      'guardrail.extensions': 'news,trading',
      'guardrail.amber-size-pct': '25',
      'guardrail.vault': VAULT,
      'guardrail.signer': SIGNER_URL,
      'guardrail.thresholds': '{"newsWindowHours":3,"volRedPct":12}',
      'guardrail.paused': 'false',
      'mpc.pubkey': INPUT.publicKey,
      'mpc.scheme': MPC_SCHEME,
      'mpc.share.server': 'sha256:aa',
      'mpc.share.agent': 'sha256:bb',
      'mpc.share.owner': 'sha256:cc',
      'agent-context': expect.stringContaining(VAULT),
    });
  });

  it('leaves out the agent and owner fingerprints of a wallet created before they existed', async () => {
    const ens = fakeEns();

    await publisher(ens.chain).publishAgent({
      ...INPUT,
      paused: true,
      fingerprints: { server: 'sha256:aa' },
    });

    const keys = decode(ens.sent[0])
      .filter((call) => call.functionName === 'setText')
      .map((call) => call.args[1]);
    expect(keys).toContain('mpc.share.server');
    expect(keys).not.toContain('mpc.share.agent');
    expect(keys).not.toContain('mpc.share.owner');
  });

  it('does not rewrite a label the owner already holds', async () => {
    const ens = fakeEns({ 'alice.carnival.eth': OWNER });

    await publisher(ens.chain).publishAgent(INPUT);

    const calls = decode(ens.sent[0]);
    expect(calls[0]?.args).toEqual([dns(AGENT_NAME), 60n, WALLET.toLowerCase()]);
    expect(calls.filter((call) => call.functionName === 'setAddress')).toHaveLength(1);
  });

  it('updates a name that already points at this wallet', async () => {
    const ens = fakeEns({ 'alice.carnival.eth': OWNER, [AGENT_NAME]: WALLET });

    await expect(publisher(ens.chain).publishAgent(INPUT)).resolves.toEqual({
      name: AGENT_NAME,
      txHash: TX_HASH,
    });
  });

  it('refuses with 409 label_taken when the label belongs to another address', async () => {
    const ens = fakeEns({ 'alice.carnival.eth': STRANGER });

    const error = await publishError(publisher(ens.chain).publishAgent(INPUT));

    expect([error.status, error.code]).toEqual([409, 'label_taken']);
    expect(ens.sent).toHaveLength(0);
  });

  it('refuses with 409 name_taken when the agent name points at another address', async () => {
    const ens = fakeEns({ [AGENT_NAME]: STRANGER });

    const error = await publishError(publisher(ens.chain).publishAgent(INPUT));

    expect([error.status, error.code]).toEqual([409, 'name_taken']);
    expect(ens.sent).toHaveLength(0);
  });

  it.each([
    ['another agent', { agent: STRANGER, owner: OWNER }, 'vault_agent_mismatch'],
    ['another owner', { agent: WALLET, owner: STRANGER }, 'vault_owner_mismatch'],
    ['no vault code', null, 'not_a_vault'],
  ])('refuses with 422 when the vault has %s', async (_case, roles, code) => {
    const ens = fakeEns();

    const error = await publishError(publisher(ens.chain, vaultWith(roles)).publishAgent(INPUT));

    expect([error.status, error.code]).toEqual([422, code]);
    expect(ens.events).toEqual([]);
  });

  it('answers 502 vault_unreadable when Hedera cannot be read', async () => {
    const vaults: VaultReader = {
      async roles() {
        throw new Error('hashio down');
      },
    };

    const error = await publishError(publisher(fakeEns().chain, vaults).publishAgent(INPUT));

    expect([error.status, error.code]).toEqual([502, 'vault_unreadable']);
  });

  it('answers 502 ens_write_failed when the transaction reverts', async () => {
    const ens = fakeEns();
    ens.chain.waitForReceipt = async () => 'reverted';

    const error = await publishError(publisher(ens.chain).publishAgent(INPUT));

    expect([error.status, error.code]).toEqual([502, 'ens_write_failed']);
  });

  it('answers 502 ens_write_failed when the simulation fails', async () => {
    const ens = fakeEns();
    ens.chain.sendMulticall = async () => {
      throw new Error('execution reverted: Unauthorized');
    };

    const error = await publishError(publisher(ens.chain).publishAgent(INPUT));

    expect([error.status, error.code]).toEqual([502, 'ens_write_failed']);
  });

  it('serialises writes: the next update starts only after the previous receipt', async () => {
    const ens = fakeEns();
    const receipts = [deferred(), deferred()];
    let waits = 0;
    ens.chain.waitForReceipt = async () => {
      ens.events.push(`wait ${String(waits + 1)}`);
      const next = receipts[waits];
      waits += 1;
      return next?.promise ?? 'success';
    };
    const subject = publisher(ens.chain);

    const first = subject.publishAgent(INPUT);
    const second = subject.publishAgent({ ...INPUT, amberSizePct: 50 });
    await vi.waitFor(() => expect(ens.events).toContain('wait 1'));
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(ens.events.filter((event) => event.startsWith('send'))).toEqual(['send 1']);
    receipts[0]?.resolve();
    await first;
    await vi.waitFor(() => expect(ens.events).toContain('wait 2'));
    receipts[1]?.resolve();
    await second;

    expect(ens.events.indexOf('send 2')).toBeGreaterThan(ens.events.indexOf('wait 1'));
    expect(ens.sent).toHaveLength(2);
  });
});

describe('SerialQueue', () => {
  it('runs tasks one at a time and keeps going after a failure', async () => {
    const queue = new SerialQueue();
    const order: string[] = [];
    const task =
      (name: string, fail = false) =>
      async () => {
        order.push(`start ${name}`);
        await new Promise((resolve) => setTimeout(resolve, 5));
        order.push(`end ${name}`);
        if (fail) {
          throw new Error(name);
        }
        return name;
      };

    const results = await Promise.allSettled([
      queue.run(task('a')),
      queue.run(task('b', true)),
      queue.run(task('c')),
    ]);

    expect(order).toEqual(['start a', 'end a', 'start b', 'end b', 'start c', 'end c']);
    expect(results.map((result) => result.status)).toEqual(['fulfilled', 'rejected', 'fulfilled']);
  });
});
