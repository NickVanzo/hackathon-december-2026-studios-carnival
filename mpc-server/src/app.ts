import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import Fastify, { type FastifyError, type FastifyInstance, type FastifyReply } from 'fastify';

import { authRoutes } from '#src/routes/auth.ts';
import { signRoutes } from '#src/routes/sign.ts';
import { walletRoutes } from '#src/routes/wallets.ts';
import { ChallengeStore } from '#src/auth/challenges.ts';
import { BODY_LIMIT_BYTES } from '#src/constants.ts';
import type { Config } from '#src/config.ts';
import { getErrorMessage } from '#src/errors.ts';
import { DklsRunner } from '#src/signing/dkls-runner.ts';
import { SignSessionStore } from '#src/signing/sessions.ts';
import { WalletStore } from '#src/wallets/store.ts';

export type BuildAppOptions = {
  now?: () => number;
  logger?: boolean;
};

/**
 * Builds the HTTP application with its security middleware, stores and routes.
 *
 * @param config - Validated server configuration.
 * @param options - `now` injects the clock; `logger` turns request logging on or off.
 * @returns A Fastify instance that has not started listening.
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
    methods: ['GET', 'POST'],
    allowedHeaders: ['content-type', 'authorization'],
  });
  app.setErrorHandler((error: FastifyError, _request, reply) => {
    app.log.error(getErrorMessage(error));
    return sendError(reply, error);
  });
  const challenges = new ChallengeStore(now);
  const store = new WalletStore(config.dataDir, config.masterKey);
  await app.register(authRoutes, { challenges });
  await app.register(walletRoutes, { store, challenges, now });
  const runner = new DklsRunner();
  app.addHook('onClose', async () => {
    await runner.close();
  });
  await app.register(signRoutes, { store, sessions: new SignSessionStore(now), runner });
  return app;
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
