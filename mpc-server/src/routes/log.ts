import type { FastifyBaseLogger, FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';

import { authenticateWallet, AuthFailure } from '#src/auth/wallet-auth.ts';
import { getErrorMessage } from '#src/errors.ts';
import { buildLogEnvelope, decisionSchema, TooLargeError } from '#src/logging/decision.ts';
import type { DecisionPublisher } from '#src/logging/publisher.ts';
import type { RateLimiter } from '#src/logging/rate-limit.ts';
import type { WalletStore } from '#src/wallets/store.ts';

export type LogRouteDeps = {
  store: WalletStore;
  publisher: DecisionPublisher | null;
  limiter: RateLimiter;
  now: () => number;
};

type WalletParams = { id: string };
type LogRequest = FastifyRequest<{ Params: WalletParams }>;

/** A route's answer: an HTTP status and a JSON body. */
type Outcome = { status: number; body: unknown };

const logBody = z.strictObject({ decision: decisionSchema });

/**
 * Registers `POST /wallets/:id/log`, which publishes an agent's risk decision to the decision log.
 *
 * @param app - The Fastify instance to register routes on.
 * @param deps - The wallet store, the publisher (null when logging is not configured), the
 *   per-wallet rate limiter and the clock.
 */
export async function logRoutes(app: FastifyInstance, deps: LogRouteDeps): Promise<void> {
  app.post<{ Params: WalletParams }>('/wallets/:id/log', async (request, reply) => {
    const outcome = await respond(() => logDecision(deps, request));
    return reply.code(outcome.status).send(outcome.body);
  });
}

async function respond(work: () => Promise<Outcome>): Promise<Outcome> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof AuthFailure) {
      return { status: error.status, body: { error: error.code } };
    }
    if (error instanceof TooLargeError) {
      return { status: 400, body: { error: 'decision_too_large' } };
    }
    throw error;
  }
}

async function logDecision(deps: LogRouteDeps, request: LogRequest): Promise<Outcome> {
  const wallet = await authenticateWallet(
    deps.store,
    request.params.id,
    request.headers.authorization,
  );
  const parsed = logBody.safeParse(request.body);
  if (!parsed.success) {
    return { status: 400, body: { error: 'invalid_request' } };
  }
  const publisher = deps.publisher;
  if (publisher === null) {
    return { status: 503, body: { error: 'log_unavailable' } };
  }
  if (!deps.limiter.tryAcquire(wallet.id)) {
    return { status: 429, body: { error: 'rate_limited' } };
  }
  const envelope = buildLogEnvelope(wallet, parsed.data.decision, new Date(deps.now()));
  return publishEnvelope(publisher, request.log, envelope);
}

async function publishEnvelope(
  publisher: DecisionPublisher,
  log: FastifyBaseLogger,
  envelope: string,
): Promise<Outcome> {
  try {
    const result = await publisher.publish(envelope);
    return { status: 200, body: { topicId: result.topicId, sequence: result.sequence } };
  } catch (error) {
    log.error(getErrorMessage(error));
    return { status: 502, body: { error: 'log_failed' } };
  }
}
