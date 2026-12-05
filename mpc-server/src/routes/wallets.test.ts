import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

import dkls from '@silencelaboratories/dkls-wasm-ll-node';
import type { FastifyInstance } from 'fastify';
import { toHex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from '#src/app.ts';
import type { Config } from '#src/config.ts';
import { decryptForUser } from '#src/crypto/user-share.ts';
import { hashApiKey } from '#src/auth/api-key.ts';
import { WalletStore } from '#src/wallets/store.ts';
import { createWallet } from '#src/test-support/create-wallet.ts';

const { Keyshare } = dkls;
const DASHBOARD_ORIGIN = 'http://localhost:5173';
const CEREMONY_TIMEOUT_MS = 20_000;
const OVERSIZED_BODY_BYTES = 600_000;

function x25519PublicKeyHex(): string {
  const { publicKey } = generateKeyPairSync('x25519');
  const jwk = publicKey.export({ format: 'jwk' });
  return toHex(Buffer.from(jwk.x ?? '', 'base64url'));
}

async function postWallet(app: FastifyInstance, body: Record<string, unknown>) {
  return app.inject({ method: 'POST', url: '/wallets', payload: body });
}

describe('POST /wallets', () => {
  let tmpRoot: string;
  let config: Config;
  let app: FastifyInstance;

  beforeEach(async () => {
    tmpRoot = await mkdtemp(path.join(process.env['TMPDIR'] ?? '/tmp', 'mpc-wallets-'));
    config = {
      masterKey: randomBytes(32),
      port: 0,
      dataDir: path.join(tmpRoot, 'data'),
      dashboardOrigin: DASHBOARD_ORIGIN,
      hedera: null,
      ens: null,
    };
    app = await buildApp(config, { logger: false });
  });

  afterEach(async () => {
    await app.close();
    await rm(tmpRoot, { recursive: true, force: true });
  });

  it(
    'creates a wallet and returns credentials for the agent',
    async () => {
      const created = await createWallet(app);

      expect(created.agentCredentials.walletId).toBe(created.walletId);
      expect(created.agentCredentials.address).toBe(created.address);
      const agentShare = Keyshare.fromBytes(
        Buffer.from(created.agentCredentials.keyshare, 'base64'),
      );
      expect(agentShare.partyId).toBe(1);
    },
    CEREMONY_TIMEOUT_MS,
  );

  it(
    'stores a user share that only the user key can open and a record holding the API key hash',
    async () => {
      const created = await createWallet(app);
      const store = new WalletStore(config.dataDir, config.masterKey);

      const record = await store.get(created.walletId);
      const userShareBlob = await readFile(
        path.join(config.dataDir, created.walletId, 'user-share.enc'),
      );
      const userShare = decryptForUser(created.userPrivateKey, userShareBlob, created.walletId);

      expect(record?.apiKeyHash).toBe(hashApiKey(created.agentCredentials.apiKey));
      expect(record?.address).toBe(created.address);
      expect(record?.ownerAddress).toBe(created.owner);
      expect(Keyshare.fromBytes(userShare).partyId).toBe(2);
    },
    CEREMONY_TIMEOUT_MS,
  );

  it(
    'rejects a challenge that has already been used',
    async () => {
      const owner = privateKeyToAccount(generatePrivateKey());
      const challenge = await issueChallenge(app, owner.address);
      const signature = await owner.signMessage({ message: challenge });
      const body = {
        ownerAddress: owner.address,
        challenge,
        signature,
        userEncryptionPublicKey: x25519PublicKeyHex(),
      };

      const first = await postWallet(app, body);
      const second = await postWallet(app, body);

      expect(first.statusCode).toBe(201);
      expect(second.statusCode).toBe(401);
      expect(second.json()).toEqual({ error: 'invalid_challenge' });
    },
    CEREMONY_TIMEOUT_MS,
  );

  it('rejects a signature made by a different account with 401 invalid_challenge', async () => {
    const owner = privateKeyToAccount(generatePrivateKey());
    const impostor = privateKeyToAccount(generatePrivateKey());
    const challenge = await issueChallenge(app, owner.address);
    const signature = await impostor.signMessage({ message: challenge });

    const response = await postWallet(app, {
      ownerAddress: owner.address,
      challenge,
      signature,
      userEncryptionPublicKey: x25519PublicKeyHex(),
    });

    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual({ error: 'invalid_challenge' });
  });

  it('rejects a user public key of the wrong length with 400 invalid_request', async () => {
    const owner = privateKeyToAccount(generatePrivateKey());
    const challenge = await issueChallenge(app, owner.address);
    const signature = await owner.signMessage({ message: challenge });

    const response = await postWallet(app, {
      ownerAddress: owner.address,
      challenge,
      signature,
      userEncryptionPublicKey: toHex(Buffer.alloc(31, 1)),
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: 'invalid_request' });
  });

  it('rejects a body with missing fields with 400 invalid_request', async () => {
    const response = await postWallet(app, {
      ownerAddress: privateKeyToAccount(generatePrivateKey()).address,
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: 'invalid_request' });
  });

  it('rejects unknown fields with 400 invalid_request', async () => {
    const owner = privateKeyToAccount(generatePrivateKey());
    const challenge = await issueChallenge(app, owner.address);
    const signature = await owner.signMessage({ message: challenge });

    const response = await postWallet(app, {
      ownerAddress: owner.address,
      challenge,
      signature,
      userEncryptionPublicKey: x25519PublicKeyHex(),
      extra: true,
    });

    expect(response.statusCode).toBe(400);
  });

  it('rejects malformed JSON with 400 invalid_request', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/wallets',
      headers: { 'content-type': 'application/json' },
      payload: '{"ownerAddress":',
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: 'invalid_request' });
  });

  it('rejects an oversized body with 413 payload_too_large', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/wallets',
      headers: { 'content-type': 'application/json' },
      payload: `{"padding":"${'a'.repeat(OVERSIZED_BODY_BYTES)}"}`,
    });

    expect(response.statusCode).toBe(413);
    expect(response.json()).toEqual({ error: 'payload_too_large' });
  });

  it(
    'answers an internal failure with a generic 500 that leaks no detail',
    async () => {
      const blockedDataDir = path.join(tmpRoot, 'not-a-directory');
      await writeFile(blockedDataDir, 'occupied');
      await app.close();
      app = await buildApp({ ...config, dataDir: blockedDataDir }, { logger: false });

      const owner = privateKeyToAccount(generatePrivateKey());
      const challenge = await issueChallenge(app, owner.address);
      const signature = await owner.signMessage({ message: challenge });
      const response = await postWallet(app, {
        ownerAddress: owner.address,
        challenge,
        signature,
        userEncryptionPublicKey: x25519PublicKeyHex(),
      });

      expect(response.statusCode).toBe(500);
      expect(response.json()).toEqual({ error: 'internal_error' });
    },
    CEREMONY_TIMEOUT_MS,
  );
});

describe('GET /wallets', () => {
  let tmpRoot: string;
  let app: FastifyInstance;

  beforeEach(async () => {
    tmpRoot = await mkdtemp(path.join(process.env['TMPDIR'] ?? '/tmp', 'mpc-list-'));
    app = await buildApp(
      {
        masterKey: randomBytes(32),
        port: 0,
        dataDir: path.join(tmpRoot, 'data'),
        dashboardOrigin: DASHBOARD_ORIGIN,
        hedera: null,
        ens: null,
      },
      { logger: false },
    );
  });

  afterEach(async () => {
    await app.close();
    await rm(tmpRoot, { recursive: true, force: true });
  });

  async function listWallets(query: string) {
    return app.inject({ method: 'GET', url: `/wallets${query}` });
  }

  it(
    "lists one owner's wallets oldest first and leaves out other owners' wallets",
    async () => {
      const owner = privateKeyToAccount(generatePrivateKey());
      const other = privateKeyToAccount(generatePrivateKey());
      const first = await createWallet(app, owner);
      await createWallet(app, other);
      const second = await createWallet(app, owner);

      const response = await listWallets(`?owner=${owner.address}`);

      expect(response.statusCode).toBe(200);
      const { wallets } = response.json<{ wallets: { walletId: string }[] }>();
      expect(wallets.map((wallet) => wallet.walletId)).toEqual([first.walletId, second.walletId]);
    },
    CEREMONY_TIMEOUT_MS,
  );

  it(
    'matches the owner address in lowercase',
    async () => {
      const owner = privateKeyToAccount(generatePrivateKey());
      const created = await createWallet(app, owner);

      const response = await listWallets(`?owner=${owner.address.toLowerCase()}`);

      expect(response.json()).toEqual({
        wallets: [
          {
            walletId: created.walletId,
            address: created.address,
            createdAt: expect.any(String),
          },
        ],
      });
    },
    CEREMONY_TIMEOUT_MS,
  );

  it(
    'returns an empty list for an unknown owner',
    async () => {
      await createWallet(app);
      const stranger = privateKeyToAccount(generatePrivateKey());

      const response = await listWallets(`?owner=${stranger.address}`);

      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({ wallets: [] });
    },
    CEREMONY_TIMEOUT_MS,
  );

  it('returns an empty list before any wallet has been created', async () => {
    const owner = privateKeyToAccount(generatePrivateKey());

    const response = await listWallets(`?owner=${owner.address}`);

    expect(response.json()).toEqual({ wallets: [] });
  });

  it('exposes only walletId, address and createdAt for each wallet', async () => {
    const owner = privateKeyToAccount(generatePrivateKey());
    await createWallet(app, owner);

    const response = await listWallets(`?owner=${owner.address}`);

    const { wallets } = response.json<{ wallets: Record<string, unknown>[] }>();
    expect(Object.keys(wallets[0] ?? {}).toSorted()).toEqual(['address', 'createdAt', 'walletId']);
    expect(response.body).not.toContain('apiKeyHash');
    expect(response.body).not.toContain('publicKey');
  });

  it.each([
    ['a missing owner', ''],
    ['an empty owner', '?owner='],
    ['a malformed address', '?owner=0x1234'],
    ['a non-hex owner', '?owner=not-an-address'],
    [
      'an unknown query parameter',
      `?owner=${privateKeyToAccount(generatePrivateKey()).address}&x=1`,
    ],
    [
      'a repeated owner parameter',
      `?owner=${privateKeyToAccount(generatePrivateKey()).address}&owner=0x1`,
    ],
  ])('answers %s with 400 invalid_request', async (_label, query) => {
    const response = await listWallets(query);

    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: 'invalid_request' });
  });
});

describe('CORS', () => {
  let tmpRoot: string;
  let app: FastifyInstance;

  beforeEach(async () => {
    tmpRoot = await mkdtemp(path.join(process.env['TMPDIR'] ?? '/tmp', 'mpc-cors-'));
    app = await buildApp(
      {
        masterKey: randomBytes(32),
        port: 0,
        dataDir: path.join(tmpRoot, 'data'),
        dashboardOrigin: DASHBOARD_ORIGIN,
        hedera: null,
        ens: null,
      },
      { logger: false },
    );
  });

  afterEach(async () => {
    await app.close();
    await rm(tmpRoot, { recursive: true, force: true });
  });

  function preflight(origin: string) {
    return app.inject({
      method: 'OPTIONS',
      url: '/wallets',
      headers: {
        origin,
        'access-control-request-method': 'POST',
        'access-control-request-headers': 'content-type',
      },
    });
  }

  it('allows the dashboard origin', async () => {
    const response = await preflight(DASHBOARD_ORIGIN);

    expect(response.headers['access-control-allow-origin']).toBe(DASHBOARD_ORIGIN);
  });

  it('never echoes a foreign origin back', async () => {
    const response = await preflight('http://evil.test');

    expect(response.headers['access-control-allow-origin']).toBe(DASHBOARD_ORIGIN);
  });
});

async function issueChallenge(app: FastifyInstance, owner: string): Promise<string> {
  const response = await app.inject({
    method: 'POST',
    url: '/auth/challenge',
    payload: { ownerAddress: owner },
  });
  return response.json<{ challenge: string }>().challenge;
}
