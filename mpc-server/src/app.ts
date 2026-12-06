import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import Fastify, { type FastifyError, type FastifyInstance, type FastifyReply } from 'fastify';

import { authRoutes } from '#src/routes/auth.ts';
import { ensRoutes } from '#src/routes/ens.ts';
import { logRoutes } from '#src/routes/log.ts';
import { signRoutes } from '#src/routes/sign.ts';
import { walletRoutes } from '#src/routes/wallets.ts';
import { ChallengeStore } from '#src/auth/challenges.ts';
import { BODY_LIMIT_BYTES, LOG_RATE_LIMIT, LOG_RATE_WINDOW_MS } from '#src/constants.ts';
import type { Config } from '#src/config.ts';
import {
  createEnsPublisher,
  createHederaVaultReader,
  createViemEnsChain,
  type EnsPublisher,
} from '#src/ens/publisher.ts';
import { createEnsGate, createViemRecordReader, type EnsGate } from '#src/ens/gate.ts';
import { getErrorMessage } from '#src/errors.ts';
import { createHederaPublisher, type DecisionPublisher } from '#src/logging/publisher.ts';
import { RateLimiter } from '#src/logging/rate-limit.ts';
import { DklsRunner } from '#src/signing/dkls-runner.ts';
import { SignSessionStore } from '#src/signing/sessions.ts';
import { WalletStore } from '#src/wallets/store.ts';

export type BuildAppOptions = {
  now?: () => number;
  logger?: boolean;
  publisher?: DecisionPublisher;
  ens?: EnsPublisher | null;
  ensGate?: EnsGate | null;
};

/**
 * Builds the HTTP application with its security middleware, stores and routes.
 *
 * @param config - Validated server configuration.
 * @param options - `now` injects the clock; `logger` turns request logging on or off; `publisher`
 *   replaces the Hedera publisher. Without it, `config.hedera` decides whether one is created.
 *   `ens` replaces the ENS publisher (null turns ENS off). Without it, `config.ens` decides.
 * @returns A Fastify instance that has not started listening.
 * @throws {Error} When `config.hedera` holds an operator key that cannot be parsed.
 */
export async function buildApp(
  config: Config,
  options: BuildAppOptions = {},
): Promise<FastifyInstance> {
  const now = options.now ?? Date.now;
  const app = Fastify({
    bodyLimit: BODY_LIMIT_BYTES,
    logger: options.logger === false ? false : { redact: ['req.headers.authorization'] },
  });
  await app.register(helmet);
  await app.register(cors, {
    origin: config.dashboardOrigin,
    methods: ['GET', 'POST', 'PUT'],
    allowedHeaders: ['content-type', 'authorization'],
  });
  app.setErrorHandler((error: FastifyError, _request, reply) => {
    app.log.error(getErrorMessage(error));
    return sendError(reply, error);
  });
  const challenges = new ChallengeStore(now);
  const store = new WalletStore(config.dataDir, config.masterKey);
  // Liveness probe: no state, no secrets, no configuration details.
  app.get('/health', () => ({ status: 'ok' }));
  await app.register(authRoutes, { challenges });
  await app.register(walletRoutes, { store, challenges, now });
  const runner = new DklsRunner();
  app.addHook('onClose', async () => {
    await runner.close();
  });
  const ensGate =
    options.ensGate === undefined
      ? config.ens === null
        ? null
        : createEnsGate(createViemRecordReader(config.ens), now)
      : options.ensGate;
  await app.register(signRoutes, { store, sessions: new SignSessionStore(now), runner, ensGate });
  const publisher = options.publisher ?? createPublisher(config);
  app.addHook('onClose', async () => {
    await publisher?.close();
  });
  const limiter = new RateLimiter(LOG_RATE_LIMIT, LOG_RATE_WINDOW_MS, now);
  await app.register(logRoutes, { store, publisher, limiter, now });
  const ens = options.ens === undefined ? createEns(config) : options.ens;
  await app.register(ensRoutes, { store, challenges, ens });
  return app;
}

function createEns(config: Config): EnsPublisher | null {
  if (config.ens === null) {
    return null;
  }
  return createEnsPublisher(
    config.ens,
    createViemEnsChain(config.ens),
    createHederaVaultReader(config.ens.hederaRpcUrl),
  );
}

function createPublisher(config: Config): DecisionPublisher | null {
  if (config.hedera === null) {
    return null;
  }
  return createHederaPublisher(config.hedera);
}

function sendError(reply: FastifyReply, error: FastifyError): FastifyReply {
  if (error.statusCode === 413) {
    return reply.code(413).send({ error: 'payload_too_large' });
  }
  if (error.statusCode === 400 || error.statusCode === 415) {
    return reply.code(400).send({ error: 'invalid_request' });
  }
  return reply.code(500).send({ error: 'internal_error' });
}
