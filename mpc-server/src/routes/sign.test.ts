import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import dkls, {
  type Message,
  type SignSession as SignSessionType,
} from '@silencelaboratories/dkls-wasm-ll-node';
import type { FastifyInstance } from 'fastify';
import { hexToBytes, recoverTransactionAddress, type Hex, type TransactionSerialized } from 'viem';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from '#src/app.ts';
import type { Config } from '#src/config.ts';
import { CHAIN_PATH, MAX_SESSIONS_PER_WALLET, SESSION_TTL_MS } from '#src/constants.ts';
import {
  shareFingerprint,
  type EnsGate,
  type EnsGateDecision,
  type EnsGateInput,
} from '#src/ens/gate.ts';
import { fromWire, toWire, type WireMessage } from '#src/mpc/wire.ts';
import { createWallet, type CreatedWallet } from '#src/test-support/create-wallet.ts';
import { WalletStore } from '#src/wallets/store.ts';

const { SignSession, Keyshare } = dkls;
const DASHBOARD_ORIGIN = 'http://localhost:5173';
const TEST_TIMEOUT_MS = 30_000;
const GARBAGE_MESSAGE = { from: 1, to: null, payload: 'AAAA' };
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

type Response = Awaited<ReturnType<typeof post>>;

type CreateBody = {
  sessionId: string;
  digest: Hex;
  serverMsg1: WireMessage;
  serverMsg2: WireMessage;
};
type PresignBody = { serverMsg3: WireMessage; serverMsg4: WireMessage };
type FinalizeBody = {
  signature: { r: Hex; s: Hex; yParity: number };
  serializedSignedTransaction: TransactionSerialized;
};

let now = 0;

/** Builds party 1's signing session from the keyshare returned by wallet creation. */
function agentSession(keyshareBase64: string): SignSessionType {
  const share = Keyshare.fromBytes(Buffer.from(keyshareBase64, 'base64'));
  return new SignSession(share, CHAIN_PATH);
}

function onlyMessage(messages: Message[]): WireMessage {
  const [message] = messages;
  if (messages.length !== 1 || message === undefined) {
    throw new Error(`expected exactly one message, got ${String(messages.length)}`);
  }
  return toWire(message);
}

function bearer(apiKey: string): Record<string, string> {
  return { authorization: `Bearer ${apiKey}` };
}

function signUrl(walletId: string): string {
  return `/wallets/${walletId}/sign-sessions`;
}

async function post(
  app: FastifyInstance,
  url: string,
  headers: Record<string, string>,
  body: object,
) {
  return app.inject({ method: 'POST', url, headers, payload: body });
}

function createSession(
  app: FastifyInstance,
  wallet: CreatedWallet,
  body: object,
  apiKey: string = wallet.agentCredentials.apiKey,
): Promise<Response> {
  return post(app, signUrl(wallet.walletId), bearer(apiKey), body);
}

function presign(
  app: FastifyInstance,
  wallet: CreatedWallet,
  sessionId: string,
  body: object,
): Promise<Response> {
  const url = `${signUrl(wallet.walletId)}/${sessionId}/presign`;
  return post(app, url, bearer(wallet.agentCredentials.apiKey), body);
}

function finalize(
  app: FastifyInstance,
  wallet: CreatedWallet,
  sessionId: string,
  body: object,
): Promise<Response> {
  const url = `${signUrl(wallet.walletId)}/${sessionId}/finalize`;
  return post(app, url, bearer(wallet.agentCredentials.apiKey), body);
}

/** Party 1's second-round messages, computed from the server's first two messages. */
function agentPresignBody(signing: SignSessionType, created: CreateBody) {
  const agentMsg2 = signing.handleMessages([fromWire(created.serverMsg1)]);
  const agentMsg3 = signing.handleMessages([fromWire(created.serverMsg2)]);
  return { agentMsg2: onlyMessage(agentMsg2), agentMsg3: onlyMessage(agentMsg3) };
}

/** Party 1's final message, computed after the server's third and fourth messages. */
function agentFinalizeBody(signing: SignSessionType, digest: Hex, presigned: PresignBody) {
  signing.handleMessages([fromWire(presigned.serverMsg3)]);
  const agentMsg4 = signing.lastMessage(hexToBytes(digest));
  return { agentMsg4: toWire(agentMsg4) };
}

/** Runs call 1 and call 2 for a wallet and returns the session id and party 1's final body. */
async function presignedSession(
  app: FastifyInstance,
  wallet: CreatedWallet,
): Promise<{ sessionId: string; finalBody: { agentMsg4: WireMessage } }> {
  const signing = agentSession(wallet.agentCredentials.keyshare);
  const agentMsg1 = toWire(signing.createFirstMessage());
  const created = await createSession(app, wallet, { transaction: TX_JSON, agentMsg1 });
  const createdBody = created.json<CreateBody>();
  const presigned = await presign(
    app,
    wallet,
    createdBody.sessionId,
    agentPresignBody(signing, createdBody),
  );
  expect(presigned.statusCode).toBe(200);
  const finalBody = agentFinalizeBody(signing, createdBody.digest, presigned.json<PresignBody>());
  return { sessionId: createdBody.sessionId, finalBody };
}

/**
 * Drives party 1 through the three calls. Stops at the first call that does not answer 200 and
 * returns that response.
 */
async function runAgentSide(app: FastifyInstance, wallet: CreatedWallet): Promise<Response> {
  const signing = agentSession(wallet.agentCredentials.keyshare);
  const agentMsg1 = toWire(signing.createFirstMessage());
  const created = await createSession(app, wallet, { transaction: TX_JSON, agentMsg1 });
  if (created.statusCode !== 200) {
    return created;
  }
  const createdBody = created.json<CreateBody>();
  const presigned = await presign(
    app,
    wallet,
    createdBody.sessionId,
    agentPresignBody(signing, createdBody),
  );
  if (presigned.statusCode !== 200) {
    return presigned;
  }
  return finalize(
    app,
    wallet,
    createdBody.sessionId,
    agentFinalizeBody(signing, createdBody.digest, presigned.json<PresignBody>()),
  );
}

describe('signing routes', () => {
  let tmpRoot: string;
  let config: Config;
  let app: FastifyInstance;
  let wallet: CreatedWallet;

  beforeEach(async () => {
    now = Date.now();
    tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'mpc-sign-'));
    config = {
      masterKey: randomBytes(32),
      port: 0,
      dataDir: path.join(tmpRoot, 'data'),
      dashboardOrigin: DASHBOARD_ORIGIN,
      hedera: null,
      ens: null,
    };
    app = await buildApp(config, { now: () => now, logger: false });
    wallet = await createWallet(app);
  }, TEST_TIMEOUT_MS);

  afterEach(async () => {
    await app.close();
    await rm(tmpRoot, { recursive: true, force: true });
  });

  describe('happy path', () => {
    it(
      'signs the transaction so that it recovers to the wallet address',
      async () => {
        const signed = await runAgentSide(app, wallet);

        expect(signed.statusCode).toBe(200);
        const body = signed.json<FinalizeBody>();
        const signer = await recoverTransactionAddress({
          serializedTransaction: body.serializedSignedTransaction,
        });
        expect(signer).toBe(wallet.address);
      },
      TEST_TIMEOUT_MS,
    );

    it(
      'returns the digest of the unsigned transaction on call 1',
      async () => {
        const signing = agentSession(wallet.agentCredentials.keyshare);
        const agentMsg1 = toWire(signing.createFirstMessage());
        const created = await createSession(app, wallet, { transaction: TX_JSON, agentMsg1 });

        expect(created.statusCode).toBe(200);
        expect(created.json<CreateBody>().digest).toMatch(/^0x[0-9a-f]{64}$/);
      },
      TEST_TIMEOUT_MS,
    );
  });

  describe('request validation', () => {
    it('rejects a transaction that does not parse', async () => {
      const signing = agentSession(wallet.agentCredentials.keyshare);
      const agentMsg1 = toWire(signing.createFirstMessage());
      const response = await createSession(app, wallet, {
        transaction: { type: 'eip1559' },
        agentMsg1,
      });

      expect(response.statusCode).toBe(400);
      expect(response.json()).toEqual({ error: 'invalid_request' });
    });

    it('rejects a first message that does not come from the agent party', async () => {
      const signing = agentSession(wallet.agentCredentials.keyshare);
      const agentMsg1 = { ...toWire(signing.createFirstMessage()), from: 2 };
      const response = await createSession(app, wallet, { transaction: TX_JSON, agentMsg1 });

      expect(response.statusCode).toBe(400);
      expect(response.json()).toEqual({ error: 'protocol_error' });
    });

    it('rejects a presign message that is not addressed to the server', async () => {
      const signing = agentSession(wallet.agentCredentials.keyshare);
      const agentMsg1 = toWire(signing.createFirstMessage());
      const created = await createSession(app, wallet, { transaction: TX_JSON, agentMsg1 });
      const createdBody = created.json<CreateBody>();
      const agentMsgs = agentPresignBody(signing, createdBody);
      const response = await presign(app, wallet, createdBody.sessionId, {
        agentMsg2: { ...agentMsgs.agentMsg2, to: null },
        agentMsg3: agentMsgs.agentMsg3,
      });

      expect(response.statusCode).toBe(400);
      expect(response.json()).toEqual({ error: 'protocol_error' });
    });
  });

  describe('authentication', () => {
    it('answers 401 when no API key is sent', async () => {
      const signing = agentSession(wallet.agentCredentials.keyshare);
      const agentMsg1 = toWire(signing.createFirstMessage());
      const response = await post(
        app,
        signUrl(wallet.walletId),
        {},
        {
          transaction: TX_JSON,
          agentMsg1,
        },
      );

      expect(response.statusCode).toBe(401);
      expect(response.json()).toEqual({ error: 'unauthorized' });
    });

    it("answers 401 for another wallet's API key", async () => {
      const other = await createWallet(app);
      const signing = agentSession(wallet.agentCredentials.keyshare);
      const agentMsg1 = toWire(signing.createFirstMessage());
      const response = await createSession(
        app,
        wallet,
        { transaction: TX_JSON, agentMsg1 },
        other.agentCredentials.apiKey,
      );

      expect(response.statusCode).toBe(401);
      expect(response.json()).toEqual({ error: 'unauthorized' });
    });

    it('answers 404 for a wallet id that is not a UUID', async () => {
      const signing = agentSession(wallet.agentCredentials.keyshare);
      const agentMsg1 = toWire(signing.createFirstMessage());
      const response = await post(
        app,
        '/wallets/..%2F../sign-sessions',
        bearer(wallet.agentCredentials.apiKey),
        { transaction: TX_JSON, agentMsg1 },
      );

      expect(response.statusCode).toBe(404);
      expect(response.json()).toEqual({ error: 'not_found' });
    });

    it('keeps a session usable after a request with a bad key', async () => {
      const signing = agentSession(wallet.agentCredentials.keyshare);
      const agentMsg1 = toWire(signing.createFirstMessage());
      const created = await createSession(app, wallet, { transaction: TX_JSON, agentMsg1 });
      const createdBody = created.json<CreateBody>();
      const presignBody = agentPresignBody(signing, createdBody);
      const url = `${signUrl(wallet.walletId)}/${createdBody.sessionId}/presign`;

      const rejected = await post(app, url, bearer('mpck_wrong'), presignBody);
      const accepted = await presign(app, wallet, createdBody.sessionId, presignBody);

      expect(rejected.statusCode).toBe(401);
      expect(accepted.statusCode).toBe(200);
    });

    it("does not let a session of one wallet be used through another wallet's URL", async () => {
      const other = await createWallet(app);
      const signing = agentSession(wallet.agentCredentials.keyshare);
      const agentMsg1 = toWire(signing.createFirstMessage());
      const created = await createSession(app, wallet, { transaction: TX_JSON, agentMsg1 });
      const createdBody = created.json<CreateBody>();
      const url = `${signUrl(other.walletId)}/${createdBody.sessionId}/presign`;
      const response = await post(
        app,
        url,
        bearer(other.agentCredentials.apiKey),
        agentPresignBody(signing, createdBody),
      );

      expect(response.statusCode).toBe(404);
      expect(response.json()).toEqual({ error: 'session_not_found' });
    });
  });

  describe('session lifecycle', () => {
    it('answers 404 when finalize is called before presign', async () => {
      const signing = agentSession(wallet.agentCredentials.keyshare);
      const agentMsg1 = toWire(signing.createFirstMessage());
      const created = await createSession(app, wallet, { transaction: TX_JSON, agentMsg1 });
      const { sessionId } = created.json<CreateBody>();
      const response = await finalize(app, wallet, sessionId, { agentMsg4: GARBAGE_MESSAGE });

      expect(response.statusCode).toBe(404);
      expect(response.json()).toEqual({ error: 'session_not_found' });
    });

    it('answers 404 to a second finalize of the same session', async () => {
      const signing = agentSession(wallet.agentCredentials.keyshare);
      const agentMsg1 = toWire(signing.createFirstMessage());
      const created = await createSession(app, wallet, { transaction: TX_JSON, agentMsg1 });
      const createdBody = created.json<CreateBody>();
      const presigned = await presign(
        app,
        wallet,
        createdBody.sessionId,
        agentPresignBody(signing, createdBody),
      );
      const finalBody = agentFinalizeBody(
        signing,
        createdBody.digest,
        presigned.json<PresignBody>(),
      );
      const first = await finalize(app, wallet, createdBody.sessionId, finalBody);
      const second = await finalize(app, wallet, createdBody.sessionId, finalBody);

      expect(first.statusCode).toBe(200);
      expect(second.statusCode).toBe(404);
      expect(second.json()).toEqual({ error: 'session_not_found' });
    });

    it(
      'answers 404 to presign after the session TTL',
      async () => {
        const signing = agentSession(wallet.agentCredentials.keyshare);
        const agentMsg1 = toWire(signing.createFirstMessage());
        const created = await createSession(app, wallet, { transaction: TX_JSON, agentMsg1 });
        const createdBody = created.json<CreateBody>();
        now += SESSION_TTL_MS + 1;
        const response = await presign(
          app,
          wallet,
          createdBody.sessionId,
          agentPresignBody(signing, createdBody),
        );

        expect(response.statusCode).toBe(404);
        expect(response.json()).toEqual({ error: 'session_not_found' });
      },
      TEST_TIMEOUT_MS,
    );

    it(
      'lets exactly one of two concurrent presign requests succeed',
      async () => {
        const signing = agentSession(wallet.agentCredentials.keyshare);
        const agentMsg1 = toWire(signing.createFirstMessage());
        const created = await createSession(app, wallet, { transaction: TX_JSON, agentMsg1 });
        const createdBody = created.json<CreateBody>();
        const body = agentPresignBody(signing, createdBody);
        const [first, second] = await Promise.all([
          presign(app, wallet, createdBody.sessionId, body),
          presign(app, wallet, createdBody.sessionId, body),
        ]);

        const statuses = [first.statusCode, second.statusCode].toSorted();
        expect(statuses).toEqual([200, 404]);
      },
      TEST_TIMEOUT_MS,
    );

    it(
      'destroys a session when the server rejects an agent message, and a fresh session still signs',
      async () => {
        const signing = agentSession(wallet.agentCredentials.keyshare);
        const agentMsg1 = toWire(signing.createFirstMessage());
        const created = await createSession(app, wallet, { transaction: TX_JSON, agentMsg1 });
        const { sessionId } = created.json<CreateBody>();
        const garbage = {
          from: 1,
          to: 0,
          payload: Buffer.from('not a dkls message').toString('base64'),
        };
        const rejected = await presign(app, wallet, sessionId, {
          agentMsg2: garbage,
          agentMsg3: garbage,
        });
        const afterRejection = await finalize(app, wallet, sessionId, { agentMsg4: garbage });

        expect(rejected.statusCode).toBe(400);
        expect(rejected.json()).toEqual({ error: 'protocol_error' });
        expect(afterRejection.statusCode).toBe(404);

        const fresh = await runAgentSide(app, wallet);
        expect(fresh.statusCode).toBe(200);
      },
      TEST_TIMEOUT_MS,
    );

    it(
      'answers 429 for the sixth open session on one wallet',
      async () => {
        const opened = await Promise.all(
          Array.from({ length: MAX_SESSIONS_PER_WALLET }, () => {
            const agentMsg1 = toWire(
              agentSession(wallet.agentCredentials.keyshare).createFirstMessage(),
            );
            return createSession(app, wallet, { transaction: TX_JSON, agentMsg1 });
          }),
        );
        expect(opened.map((response) => response.statusCode)).toEqual(
          Array.from({ length: MAX_SESSIONS_PER_WALLET }, () => 200),
        );
        const agentMsg1 = toWire(
          agentSession(wallet.agentCredentials.keyshare).createFirstMessage(),
        );
        const capped = await createSession(app, wallet, { transaction: TX_JSON, agentMsg1 });

        expect(capped.statusCode).toBe(429);
        expect(capped.json()).toEqual({ error: 'too_many_sessions' });
      },
      TEST_TIMEOUT_MS,
    );
  });

  describe('final message from another signing', () => {
    it(
      "never returns a signature built from another wallet's final message",
      async () => {
        const other = await createWallet(app);
        const foreign = await presignedSession(app, other);
        const ours = await presignedSession(app, wallet);

        const response = await finalize(app, wallet, ours.sessionId, foreign.finalBody);

        expect(response.statusCode).not.toBe(200);
        expect([400, 422]).toContain(response.statusCode);
      },
      TEST_TIMEOUT_MS,
    );
  });

  describe('ENS gate', () => {
    const ENS_NAME = 'abcd1234.mcp.alice.carnival.eth';
    let decision: EnsGateDecision;
    let seen: EnsGateInput[];

    beforeEach(async () => {
      decision = { allowed: true };
      seen = [];
      const ensGate: EnsGate = {
        async check(input) {
          seen.push(input);
          return decision;
        },
      };
      await app.close();
      app = await buildApp(config, { now: () => now, logger: false, ensGate });
    });

    async function nameWallet(): Promise<void> {
      await new WalletStore(config.dataDir, config.masterKey).setEnsName(wallet.walletId, ENS_NAME);
    }

    it(
      'does not consult ENS for a wallet without a published name',
      async () => {
        const response = await runAgentSide(app, wallet);

        expect(response.statusCode).toBe(200);
        expect(seen).toEqual([]);
      },
      TEST_TIMEOUT_MS,
    );

    it(
      'signs for a named wallet when the gate allows, passing the name, wallet, transaction and share',
      async () => {
        await nameWallet();

        const response = await runAgentSide(app, wallet);

        expect(response.statusCode).toBe(200);
        expect(seen).toHaveLength(1);
        expect(seen[0]?.name).toBe(ENS_NAME);
        expect(seen[0]?.wallet).toBe(wallet.address);
        expect(seen[0]?.transaction.to).toBe(TX_JSON.to);
        const record = await new WalletStore(config.dataDir, config.masterKey).get(wallet.walletId);
        expect(shareFingerprint(seen[0]?.serverShare ?? new Uint8Array())).toBe(
          record?.shareFingerprints?.server,
        );
      },
      TEST_TIMEOUT_MS,
    );

    it.each([
      ['ens_paused', 403],
      ['ens_name_mismatch', 403],
      ['ens_vault_mismatch', 403],
      ['ens_share_mismatch', 403],
      ['ens_unreadable', 503],
    ] as const)('refuses to open a session on %s', async (code, status) => {
      await nameWallet();
      decision = { allowed: false, code };
      const signing = agentSession(wallet.agentCredentials.keyshare);

      const response = await createSession(app, wallet, {
        transaction: TX_JSON,
        agentMsg1: toWire(signing.createFirstMessage()),
      });

      expect(response.statusCode).toBe(status);
      expect(response.json()).toEqual({ error: code, ensName: ENS_NAME });
    });
  });
});
