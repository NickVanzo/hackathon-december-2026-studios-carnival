import { isAddress } from 'viem';
import type { Address } from 'viem';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

import { CHALLENGE_PURPOSES, type ChallengeStore } from '#src/auth/challenges.ts';

export const addressSchema = z.custom<Address>(
  (value) => typeof value === 'string' && isAddress(value),
);

const challengeBody = z.strictObject({
  ownerAddress: addressSchema,
  purpose: z.enum(CHALLENGE_PURPOSES).optional(),
});

export type AuthRouteDeps = { challenges: ChallengeStore };

/**
 * Registers the owner challenge route. `purpose` is `create-wallet` (the default) or `update-ens`.
 *
 * @param app - The Fastify instance to register routes on.
 * @param deps - Stores shared with the rest of the application.
 */
export async function authRoutes(app: FastifyInstance, deps: AuthRouteDeps): Promise<void> {
  app.post('/auth/challenge', async (request, reply) => {
    const parsed = challengeBody.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'invalid_request' });
    }
    return { challenge: deps.challenges.issue(parsed.data.ownerAddress, parsed.data.purpose) };
  });
}
