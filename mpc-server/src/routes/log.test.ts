import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from '#src/app.ts';
import type { Config } from '#src/config.ts';
import type { DecisionPublisher } from '#src/logging/publisher.ts';
import { createWallet, type CreatedWallet } from '#src/test-support/create-wallet.ts';

const DASHBOARD_ORIGIN = 'http://localhost:5173';
const TEST_TIMEOUT_MS = 30_000;
const TOPIC_ID = '0.0.777';
const LOG_LIMIT = 30;

const DECISION = {
  ts: '2026-12-05T12:00:00.000Z',
  level: 'GREEN',
  reasons: ['volatility within limits'],
  action: 'swap',
  side: 'HBAR->USDC',
  amountIn: '200',
  txHash: null,
  demo: false,
};

type FakePublisher = DecisionPublisher & { messages: string[] };

/** A publisher that records every message it is asked to send. */
function recordingPublisher(): FakePublisher {
  const messages: string[] = [];
  return {
    messages,
    async publish(message) {
      messages.push(message);
      return { topicId: TOPIC_ID, sequence: messages.length };
    },
    async close() {},
  };
}

function failingPublisher(error: Error): DecisionPublisher {
  return {
    async publish() {
      throw error;
    },
    async close() {},
  };
}

function bearer(apiKey: string): Record<string, string> {
  return { authorization: `Bearer ${apiKey}` };
}

function logUrl(walletId: string): string {
  return `/wallets/${walletId}/log`;
}

function postLog(
  app: FastifyInstance,
  wallet: CreatedWallet,
  body: object,
  headers: Record<string, string> = bearer(wallet.agentCredentials.apiKey),
) {
  return app.inject({ method: 'POST', url: logUrl(wallet.walletId), headers, payload: body });
}

describe('POST /wallets/:id/log', () => {
  let tmpRoot: string;
  let config: Config;
  let app: FastifyInstance;
  let publisher: FakePublisher;
  let wallet: CreatedWallet;

  beforeEach(async () => {
    tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'mpc-log-'));
    config = {
      masterKey: randomBytes(32),
      port: 0,
      dataDir: path.join(tmpRoot, 'data'),
      dashboardOrigin: DASHBOARD_ORIGIN,
      hedera: null,
      ens: null,
    };
    publisher = recordingPublisher();
    app = await buildApp(config, { logger: false, publisher });
    wallet = await createWallet(app);
  }, TEST_TIMEOUT_MS);

  afterEach(async () => {
    await app.close();
    await rm(tmpRoot, { recursive: true, force: true });
  });

  it('publishes the decision and answers with the topic and sequence number', async () => {
    const response = await postLog(app, wallet, { decision: DECISION });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ topicId: TOPIC_ID, sequence: 1 });
    expect(publisher.messages).toHaveLength(1);
    const [message] = publisher.messages;
    const envelope = JSON.parse(message ?? '') as {
      walletId: string;
      decision: { level: string };
    };
    expect(envelope.walletId).toBe(wallet.walletId);
    expect(envelope.decision.level).toBe('GREEN');
  });

  it('answers 401 when the API key is missing', async () => {
    const response = await postLog(app, wallet, { decision: DECISION }, {});

    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual({ error: 'unauthorized' });
  });

  it('answers 401 when the API key is wrong', async () => {
    const other = await createWallet(app);
    const response = await postLog(
      app,
      wallet,
      { decision: DECISION },
      bearer(other.agentCredentials.apiKey),
    );

    expect(response.statusCode).toBe(401);
    expect(publisher.messages).toHaveLength(0);
  });

  it('answers 404 for an unknown wallet', async () => {
    const response = await app.inject({
      method: 'POST',
      url: logUrl('00000000-0000-4000-8000-000000000000'),
      headers: bearer(wallet.agentCredentials.apiKey),
      payload: { decision: DECISION },
    });

    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({ error: 'not_found' });
  });

  it('answers 400 for a body that does not match the decision schema', async () => {
    const response = await postLog(app, wallet, { decision: { ...DECISION, level: 'PURPLE' } });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: 'invalid_request' });
    expect(publisher.messages).toHaveLength(0);
  });

  it('answers 400 decision_too_large and publishes nothing when the envelope is over the limit', async () => {
    const reasons = Array.from({ length: 10 }, () => 'x'.repeat(200));
    const response = await postLog(app, wallet, { decision: { ...DECISION, reasons } });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: 'decision_too_large' });
    expect(publisher.messages).toHaveLength(0);
  });

  it('answers 429 on the call after the wallet has used its quota for the window', async () => {
    const allowed = await Promise.all(
      Array.from({ length: LOG_LIMIT }, () => postLog(app, wallet, { decision: DECISION })),
    );
    expect(allowed.map((response) => response.statusCode)).toEqual(Array(LOG_LIMIT).fill(200));

    const refused = await postLog(app, wallet, { decision: DECISION });

    expect(refused.statusCode).toBe(429);
    expect(refused.json()).toEqual({ error: 'rate_limited' });
  });

  it('keeps another wallet unaffected by one wallet exhausting its quota', async () => {
    const other = await createWallet(app);
    await Promise.all(
      Array.from({ length: LOG_LIMIT }, () => postLog(app, wallet, { decision: DECISION })),
    );

    const response = await postLog(app, other, { decision: DECISION });

    expect(response.statusCode).toBe(200);
  });

  it('answers 502 log_failed without leaking the publisher error text', async () => {
    await app.close();
    app = await buildApp(config, {
      logger: false,
      publisher: failingPublisher(new Error('INVALID_SIGNATURE operator 0.0.12345')),
    });
    wallet = await createWallet(app);

    const response = await postLog(app, wallet, { decision: DECISION });

    expect(response.statusCode).toBe(502);
    expect(response.json()).toEqual({ error: 'log_failed' });
    expect(response.body).not.toContain('0.0.12345');
  });

  it('answers 503 log_unavailable when no publisher and no Hedera config are present', async () => {
    await app.close();
    app = await buildApp(config, { logger: false });
    wallet = await createWallet(app);

    const response = await postLog(app, wallet, { decision: DECISION });

    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({ error: 'log_unavailable' });
  });
});
