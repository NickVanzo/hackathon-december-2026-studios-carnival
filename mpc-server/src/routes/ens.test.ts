import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import type { FastifyInstance } from 'fastify';
import { decodeFunctionData } from 'viem';
import type { Address, Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount, type LocalAccount } from 'viem/accounts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from '#src/app.ts';
import type { Config } from '#src/config.ts';
import { shareFingerprint } from '#src/ens/gate.ts';
import { agentCode, MPC_SCHEME, resolverAbi } from '#src/ens/names.ts';
import { createEnsPublisher, type EnsChain, type VaultReader } from '#src/ens/publisher.ts';
import { createWallet, type CreatedWallet } from '#src/test-support/create-wallet.ts';

const DASHBOARD_ORIGIN = 'http://localhost:5173';
const TEST_TIMEOUT_MS = 30_000;
const VAULT: Address = '0x3333333333333333333333333333333333333333';
const STRANGER: Address = '0x4444444444444444444444444444444444444444';
const TX_HASH: Hex = `0x${'cd'.repeat(32)}`;

/** ENS whose address records live in a map; `sends` counts multicall transactions. */
function fakeEns(records: Record<string, Address>) {
  const state = { sends: 0, calls: [] as Hex[] };
  const chain: EnsChain = {
    async resolveAddress(name) {
      return records[name] ?? null;
    },
    async sendMulticall(_parent, calls) {
      state.sends += 1;
      state.calls = calls;
      return TX_HASH;
    },
    async waitForReceipt() {
      return 'success';
    },
  };
  return { chain, state };
}

describe('PUT /wallets/:id/ens', () => {
  let tmpRoot: string;
  let config: Config;
  let app: FastifyInstance;
  let owner: LocalAccount;
  let wallet: CreatedWallet;
  let records: Record<string, Address>;
  let ens: ReturnType<typeof fakeEns>;
  let vaultRoles: { agent: Address; owner: Address } | null;

  async function start(): Promise<void> {
    const vaults: VaultReader = {
      async roles() {
        return vaultRoles;
      },
    };
    const publisher = createEnsPublisher(
      { parent: 'carnival.eth', signerUrl: 'https://signer.example' },
      ens.chain,
      vaults,
    );
    app = await buildApp(config, { logger: false, ens: publisher });
  }

  beforeEach(async () => {
    tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'mpc-ens-'));
    config = {
      masterKey: randomBytes(32),
      port: 0,
      dataDir: path.join(tmpRoot, 'data'),
      dashboardOrigin: DASHBOARD_ORIGIN,
      hedera: null,
      ens: null,
    };
    records = {};
    ens = fakeEns(records);
    await start();
    owner = privateKeyToAccount(generatePrivateKey());
    wallet = await createWallet(app, owner);
    vaultRoles = { agent: wallet.address, owner: owner.address };
  }, TEST_TIMEOUT_MS);

  afterEach(async () => {
    await app.close();
    await rm(tmpRoot, { recursive: true, force: true });
  });

  async function signedChallenge(
    signer: LocalAccount,
    purpose: string | undefined = 'update-ens',
  ): Promise<{ challenge: string; signature: Hex }> {
    const response = await app.inject({
      method: 'POST',
      url: '/auth/challenge',
      payload:
        purpose === undefined
          ? { ownerAddress: signer.address }
          : { ownerAddress: signer.address, purpose },
    });
    const { challenge } = response.json<{ challenge: string }>();
    return { challenge, signature: await signer.signMessage({ message: challenge }) };
  }

  async function putEns(
    overrides: Record<string, unknown> = {},
    signer: LocalAccount = owner,
    walletId: string = wallet.walletId,
  ) {
    const auth = await signedChallenge(signer);
    return app.inject({
      method: 'PUT',
      url: `/wallets/${walletId}/ens`,
      payload: {
        ownerAddress: signer.address,
        ...auth,
        label: 'Alice',
        extensions: 'news,trading',
        amberSizePct: 25,
        vault: VAULT,
        ...overrides,
      },
    });
  }

  it('publishes the records, stores the name and lists it with the wallet', async () => {
    const response = await putEns();

    const name = `${agentCode(wallet.walletId)}.mcp.alice.carnival.eth`;
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ name, txHash: TX_HASH });
    expect(ens.state.sends).toBe(1);
    const list = await app.inject({ method: 'GET', url: `/wallets?owner=${owner.address}` });
    expect(list.json()).toEqual({
      wallets: [
        {
          walletId: wallet.walletId,
          address: wallet.address,
          createdAt: expect.any(String),
          ensName: name,
        },
      ],
    });
  });

  function sentTexts(): Record<string, string> {
    const texts: Record<string, string> = {};
    for (const data of ens.state.calls) {
      const call = decodeFunctionData({ abi: resolverAbi, data });
      if (call.functionName === 'setText') {
        texts[call.args[1]] = call.args[2];
      }
    }
    return texts;
  }

  it('publishes the MPC records: public key, scheme and the three share fingerprints', async () => {
    await putEns();

    const texts = sentTexts();
    const keyshare = Buffer.from(wallet.agentCredentials.keyshare, 'base64');
    expect(texts['mpc.pubkey']).toMatch(/^0x0[23][0-9a-f]{64}$/);
    expect(texts['mpc.scheme']).toBe(MPC_SCHEME);
    expect(texts['mpc.share.agent']).toBe(shareFingerprint(keyshare));
    expect(texts['mpc.share.server']).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(texts['mpc.share.owner']).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(
      new Set([texts['mpc.share.agent'], texts['mpc.share.server'], texts['mpc.share.owner']]).size,
    ).toBe(3);
  });

  it('publishes the thresholds as one JSON record, empty when none are sent', async () => {
    await putEns();
    expect(sentTexts()['guardrail.thresholds']).toBe('{}');

    await putEns({ thresholds: { impactRedPct: 5, volAmberPct: 4.5 } });
    expect(sentTexts()['guardrail.thresholds']).toBe('{"volAmberPct":4.5,"impactRedPct":5}');
  });

  it.each([
    ['an unknown threshold', { thresholds: { maxLeverage: 3 } }],
    ['a negative threshold', { thresholds: { volAmberPct: -1 } }],
    ['a threshold that is not a number', { thresholds: { volAmberPct: '5' } }],
  ])('answers 400 invalid_request for %s', async (_case, overrides) => {
    const response = await putEns(overrides);

    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: 'invalid_request' });
    expect(ens.state.sends).toBe(0);
  });

  it('publishes guardrail.paused, false unless the owner pauses the agent', async () => {
    await putEns();
    expect(sentTexts()['guardrail.paused']).toBe('false');

    await putEns({ paused: true });
    expect(sentTexts()['guardrail.paused']).toBe('true');
  });

  it('answers 503 ens_not_configured and writes nothing when ENS is off', async () => {
    await app.close();
    app = await buildApp(config, { logger: false });

    const response = await app.inject({
      method: 'PUT',
      url: `/wallets/${wallet.walletId}/ens`,
      payload: {},
    });

    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({ error: 'ens_not_configured' });
  });

  it.each([
    ['a label with two parts', { label: 'alice.bob' }, 'invalid_label'],
    ['a label that is too short', { label: 'al' }, 'invalid_label'],
    ['a label with an underscore', { label: 'al_ice' }, 'invalid_label'],
    ['an unknown extension', { extensions: 'weather' }, 'invalid_request'],
    ['an AMBER size above 100', { amberSizePct: 101 }, 'invalid_request'],
    ['a negative AMBER size', { amberSizePct: -1 }, 'invalid_request'],
    ['an AMBER size given as text', { amberSizePct: '25' }, 'invalid_request'],
    ['a vault that is not an address', { vault: '0x1234' }, 'invalid_request'],
    ['an unknown field', { extra: true }, 'invalid_request'],
  ])('answers 400 for %s', async (_case, overrides, code) => {
    const response = await putEns(overrides);

    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: code });
    expect(ens.state.sends).toBe(0);
  });

  it('answers 404 for an unknown wallet', async () => {
    const response = await putEns({}, owner, '00000000-0000-4000-8000-000000000000');

    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({ error: 'not_found' });
  });

  it('answers 401 for a challenge issued to create a wallet', async () => {
    const auth = await signedChallenge(owner, 'create-wallet');

    const response = await putEns(auth);

    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual({ error: 'invalid_challenge' });
  });

  it('answers 401 when the signature is not the claimed owner', async () => {
    const auth = await signedChallenge(owner);
    const forged = await privateKeyToAccount(generatePrivateKey()).signMessage({
      message: auth.challenge,
    });

    const response = await putEns({ challenge: auth.challenge, signature: forged });

    expect(response.statusCode).toBe(401);
  });

  it('answers 403 not_owner when another account signs for the wallet', async () => {
    const response = await putEns({}, privateKeyToAccount(generatePrivateKey()));

    expect(response.statusCode).toBe(403);
    expect(response.json()).toEqual({ error: 'not_owner' });
    expect(ens.state.sends).toBe(0);
  });

  it('answers 409 label_taken when another owner holds the label', async () => {
    records['alice.carnival.eth'] = STRANGER;

    const response = await putEns();

    expect(response.statusCode).toBe(409);
    expect(response.json()).toEqual({ error: 'label_taken' });
    expect(ens.state.sends).toBe(0);
  });

  it('answers 422 vault_agent_mismatch when the vault trades for another agent', async () => {
    vaultRoles = { agent: STRANGER, owner: owner.address };

    const response = await putEns();

    expect(response.statusCode).toBe(422);
    expect(response.json()).toEqual({ error: 'vault_agent_mismatch' });
    expect(ens.state.sends).toBe(0);
  });

  it('answers 422 vault_owner_mismatch when the vault belongs to someone else', async () => {
    vaultRoles = { agent: wallet.address, owner: STRANGER };

    const response = await putEns();

    expect(response.statusCode).toBe(422);
    expect(response.json()).toEqual({ error: 'vault_owner_mismatch' });
  });

  it('allows PUT from the dashboard origin in a CORS preflight', async () => {
    const response = await app.inject({
      method: 'OPTIONS',
      url: `/wallets/${wallet.walletId}/ens`,
      headers: {
        origin: DASHBOARD_ORIGIN,
        'access-control-request-method': 'PUT',
        'access-control-request-headers': 'content-type',
      },
    });

    expect(response.headers['access-control-allow-methods']).toContain('PUT');
  });
});
