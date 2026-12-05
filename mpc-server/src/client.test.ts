import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

import type { FastifyInstance } from 'fastify';
import { recoverTransactionAddress } from 'viem';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from '#src/app.ts';
import {
  DigestMismatchError,
  signTransaction,
  SigningError,
  submitDecision,
  type DecisionJson,
} from '#src/client.ts';
import type { Config } from '#src/config.ts';
import type { DecisionPublisher } from '#src/logging/publisher.ts';
import type { UnsignedTransactionJson } from '#src/transactions.ts';
import { createWallet, type CreatedWallet } from '#src/test-support/create-wallet.ts';

const DASHBOARD_ORIGIN = 'http://localhost:5173';
const TEST_TIMEOUT_MS = 30_000;
const EIP1559_TX: UnsignedTransactionJson = {
  type: 'eip1559',
  chainId: 296,
  nonce: 0,
  to: '0x000000000000000000000000000000000000dEaD',
  value: '1',
  gas: '21000',
  maxFeePerGas: '1000000000',
  maxPriorityFeePerGas: '1',
};
const TOPIC_ID = '0.0.777';
const DECISION: DecisionJson = {
  ts: '2026-12-05T12:00:00.000Z',
  level: 'GREEN',
  reasons: ['volatility within limits'],
  action: 'swap',
  side: 'HBAR->USDC',
  amountIn: '200',
  txHash: null,
  demo: false,
};
const LEGACY_TX: UnsignedTransactionJson = {
  type: 'legacy',
  chainId: 296,
  nonce: 3,
  to: '0x000000000000000000000000000000000000dEaD',
  value: '0',
  gas: '21000',
  gasPrice: '1000000000',
};

type Running = { app: FastifyInstance; baseUrl: string };

/** Starts the app on a real loopback listener and returns the base URL the client should use. */
async function listen(app: FastifyInstance): Promise<string> {
  await app.listen({ port: 0, host: '127.0.0.1' });
  const address = app.server.address() as AddressInfo;
  return `http://127.0.0.1:${String(address.port)}`;
}

async function start(
  config: Config,
  options: { publisher?: DecisionPublisher } = {},
): Promise<Running> {
  const app = await buildApp(config, { logger: false, ...options });
  return { app, baseUrl: await listen(app) };
}

/** Records the URL of every request, and lets a test rewrite the response for one URL. */
function recordingFetch(
  rewrite: (url: string, response: Response) => Response | Promise<Response> = (_url, response) =>
    response,
): { fetch: typeof fetch; urls: string[] } {
  const urls: string[] = [];
  const wrapped: typeof fetch = async (input, init) => {
    const url = input instanceof URL ? input.href : String(input);
    urls.push(url);
    return rewrite(url, await fetch(input, init));
  };
  return { fetch: wrapped, urls };
}

describe('signTransaction', () => {
  let tmpRoot: string;
  let config: Config;
  let running: Running;
  let wallet: CreatedWallet;

  beforeEach(async () => {
    tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'mpc-client-'));
    config = {
      masterKey: randomBytes(32),
      port: 0,
      dataDir: path.join(tmpRoot, 'data'),
      dashboardOrigin: DASHBOARD_ORIGIN,
      hedera: null,
      ens: null,
    };
    running = await start(config);
    wallet = await createWallet(running.app);
  }, TEST_TIMEOUT_MS);

  afterEach(async () => {
    await running.app.close();
    await rm(tmpRoot, { recursive: true, force: true });
  });

  function sign(
    transaction: UnsignedTransactionJson,
    overrides: { fetch?: typeof fetch; apiKey?: string } = {},
  ) {
    return signTransaction({
      baseUrl: running.baseUrl,
      credentials: {
        ...wallet.agentCredentials,
        apiKey: overrides.apiKey ?? wallet.agentCredentials.apiKey,
      },
      transaction,
      ...(overrides.fetch === undefined ? {} : { fetch: overrides.fetch }),
    });
  }

  it(
    'signs an EIP-1559 transaction that recovers to the wallet address',
    async () => {
      const signed = await sign(EIP1559_TX);

      const signer = await recoverTransactionAddress({
        serializedTransaction: signed.serializedSignedTransaction,
      });
      expect(signer).toBe(wallet.address);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'signs a legacy transaction that recovers to the wallet address',
    async () => {
      const signed = await sign(LEGACY_TX);

      const signer = await recoverTransactionAddress({
        serializedTransaction: signed.serializedSignedTransaction,
      });
      expect(signer).toBe(wallet.address);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'throws DigestMismatchError when the server reports another digest, and sends no presign',
    async () => {
      const forged = `0x${'ab'.repeat(32)}`;
      const recorder = recordingFetch((url, response) => {
        if (!url.endsWith('/sign-sessions')) {
          return response;
        }
        return rewriteDigest(response, forged);
      });

      const attempt = sign(EIP1559_TX, { fetch: recorder.fetch });

      await expect(attempt).rejects.toBeInstanceOf(DigestMismatchError);
      expect(recorder.urls.some((url) => url.includes('/presign'))).toBe(false);
      expect(recorder.urls.some((url) => url.includes('/finalize'))).toBe(false);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'throws SigningError with status 401 for a wrong API key',
    async () => {
      const attempt = sign(EIP1559_TX, { apiKey: 'mpck_wrong' });

      await expect(attempt).rejects.toMatchObject({ status: 401, code: 'unauthorized' });
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'throws SigningError with status 0 and code network_error when the server is unreachable',
    async () => {
      const closed = await start(config);
      const port = (closed.app.server.address() as AddressInfo).port;
      await closed.app.close();

      const attempt = signTransaction({
        baseUrl: `http://127.0.0.1:${String(port)}`,
        credentials: wallet.agentCredentials,
        transaction: EIP1559_TX,
      });

      await expect(attempt).rejects.toMatchObject({ status: 0, code: 'network_error' });
    },
    TEST_TIMEOUT_MS,
  );

  it('uses unknown as the code for an error response without a JSON error field', async () => {
    const recorder = recordingFetch(
      () => new Response('<html>bad gateway</html>', { status: 502 }),
    );

    const attempt = sign(EIP1559_TX, { fetch: recorder.fetch });

    await expect(attempt).rejects.toMatchObject({ status: 502, code: 'unknown' });
  });

  it('throws SigningError with status 0 when a successful response is not the expected shape', async () => {
    const recorder = recordingFetch(() => Response.json({ unexpected: true }));

    const attempt = sign(EIP1559_TX, { fetch: recorder.fetch });

    await expect(attempt).rejects.toMatchObject({ status: 0, code: 'protocol_error' });
  });

  it('rejects a baseUrl that is not http or https', async () => {
    const attempt = signTransaction({
      baseUrl: 'file:///etc/passwd',
      credentials: wallet.agentCredentials,
      transaction: EIP1559_TX,
    });

    await expect(attempt).rejects.toThrow(TypeError);
  });

  it('rejects credentials that are missing a field before any request is sent', async () => {
    const recorder = recordingFetch();
    const { keyshare: _keyshare, ...incomplete } = wallet.agentCredentials;

    const attempt = signTransaction({
      baseUrl: running.baseUrl,
      credentials: incomplete as typeof wallet.agentCredentials,
      transaction: EIP1559_TX,
      fetch: recorder.fetch,
    });

    await expect(attempt).rejects.toThrow(TypeError);
    expect(recorder.urls).toEqual([]);
  });
});

describe('signing across restarts', () => {
  let tmpRoot: string;
  let config: Config;

  beforeEach(async () => {
    tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'mpc-restart-'));
    config = {
      masterKey: randomBytes(32),
      port: 0,
      dataDir: path.join(tmpRoot, 'data'),
      dashboardOrigin: DASHBOARD_ORIGIN,
      hedera: null,
      ens: null,
    };
  });

  afterEach(async () => {
    await rm(tmpRoot, { recursive: true, force: true });
  });

  it(
    'signs after a restart with the same master key, and fails with a different master key',
    async () => {
      const first = await start(config);
      const wallet = await createWallet(first.app);
      await first.app.close();

      const restarted = await start(config);
      const signed = await signTransaction({
        baseUrl: restarted.baseUrl,
        credentials: wallet.agentCredentials,
        transaction: EIP1559_TX,
      });
      await restarted.app.close();

      const signer = await recoverTransactionAddress({
        serializedTransaction: signed.serializedSignedTransaction,
      });
      expect(signer).toBe(wallet.address);

      const wrongKey = await start({ ...config, masterKey: randomBytes(32) });
      const attempt = signTransaction({
        baseUrl: wrongKey.baseUrl,
        credentials: wallet.agentCredentials,
        transaction: EIP1559_TX,
      });
      await expect(attempt).rejects.toMatchObject({ status: 500 });
      await wrongKey.app.close();
    },
    TEST_TIMEOUT_MS,
  );
});

describe('submitDecision', () => {
  let tmpRoot: string;
  let config: Config;
  let running: Running;
  let wallet: CreatedWallet;

  beforeEach(async () => {
    tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'mpc-decision-'));
    config = {
      masterKey: randomBytes(32),
      port: 0,
      dataDir: path.join(tmpRoot, 'data'),
      dashboardOrigin: DASHBOARD_ORIGIN,
      hedera: null,
      ens: null,
    };
    running = await start(config, { publisher: fakePublisher() });
    wallet = await createWallet(running.app);
  }, TEST_TIMEOUT_MS);

  afterEach(async () => {
    await running.app.close();
    await rm(tmpRoot, { recursive: true, force: true });
  });

  it(
    'returns the topic id and sequence number the server reports',
    async () => {
      const receipt = await submitDecision({
        baseUrl: running.baseUrl,
        credentials: wallet.agentCredentials,
        decision: DECISION,
      });

      expect(receipt).toEqual({ topicId: TOPIC_ID, sequence: 1 });
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'throws SigningError with status 401 for a wrong API key',
    async () => {
      const attempt = submitDecision({
        baseUrl: running.baseUrl,
        credentials: { ...wallet.agentCredentials, apiKey: 'mpck_wrong' },
        decision: DECISION,
      });

      await expect(attempt).rejects.toBeInstanceOf(SigningError);
      await expect(attempt).rejects.toMatchObject({ status: 401, code: 'unauthorized' });
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'throws SigningError with status 400 when the server rejects the decision',
    async () => {
      const attempt = submitDecision({
        baseUrl: running.baseUrl,
        credentials: wallet.agentCredentials,
        decision: { ...DECISION, level: 'PURPLE' as DecisionJson['level'] },
      });

      await expect(attempt).rejects.toMatchObject({ status: 400, code: 'invalid_request' });
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'throws SigningError with status 503 and code log_unavailable when the server has no publisher',
    async () => {
      await running.app.close();
      running = await start(config);

      const attempt = submitDecision({
        baseUrl: running.baseUrl,
        credentials: wallet.agentCredentials,
        decision: DECISION,
      });

      await expect(attempt).rejects.toMatchObject({ status: 503, code: 'log_unavailable' });
    },
    TEST_TIMEOUT_MS,
  );
});

function fakePublisher(): DecisionPublisher {
  let sequence = 0;
  return {
    async publish() {
      sequence += 1;
      return { topicId: TOPIC_ID, sequence };
    },
    async close() {},
  };
}

/** Replaces the `digest` field of a JSON response with another value, keeping the status. */
async function rewriteDigest(response: Response, digest: string): Promise<Response> {
  const body = (await response.json()) as Record<string, unknown>;
  return Response.json({ ...body, digest }, { status: response.status });
}
