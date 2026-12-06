import type { FastifyBaseLogger, FastifyInstance, FastifyRequest } from 'fastify';
import { getAddress, isAddressEqual } from 'viem';
import { z } from 'zod';

import type { ChallengeStore } from '#src/auth/challenges.ts';
import { shareFingerprint } from '#src/ens/gate.ts';
import { EXTENSION_VALUES, parseLabel, THRESHOLD_KEYS } from '#src/ens/names.ts';
import { EnsPublishError, type EnsPublisher } from '#src/ens/publisher.ts';
import { getErrorMessage } from '#src/errors.ts';
import { addressSchema } from '#src/routes/auth.ts';
import { hexSignatureSchema } from '#src/routes/wallets.ts';
import type { WalletStore } from '#src/wallets/store.ts';

export type EnsRouteDeps = {
  store: WalletStore;
  challenges: ChallengeStore;
  /** Null when `ENS_WRITER_KEY` is not set. */
  ens: EnsPublisher | null;
};

type WalletParams = { id: string };
type EnsRequest = FastifyRequest<{ Params: WalletParams }>;

/** A route's answer: an HTTP status and a JSON body. */
type Outcome = { status: number; body: unknown };

const MAX_LABEL_INPUT = 64;

const MAX_THRESHOLD = 10_000;
const thresholdsSchema = z.strictObject(
  Object.fromEntries(
    THRESHOLD_KEYS.map((key) => [key, z.number().min(0).max(MAX_THRESHOLD).optional()]),
  ) as Record<(typeof THRESHOLD_KEYS)[number], z.ZodOptional<z.ZodNumber>>,
);

const ensBody = z.strictObject({
  ownerAddress: addressSchema,
  challenge: z.string().max(1024),
  signature: hexSignatureSchema,
  label: z.string().max(MAX_LABEL_INPUT),
  extensions: z.enum(EXTENSION_VALUES),
  amberSizePct: z.number().min(0).max(100),
  vault: addressSchema,
  /** Soft-guardrail thresholds; a missing key means the MCP's default. */
  thresholds: thresholdsSchema.optional(),
  /** The owner's kill switch: while true, the co-signer refuses to sign for this agent. */
  paused: z.boolean().optional(),
});

/**
 * Registers `PUT /wallets/:id/ens`, which publishes or updates an agent's ENS records.
 *
 * The owner authenticates with a challenge issued for the `update-ens` purpose and signed with
 * EIP-191, the same flow as wallet creation.
 *
 * @param app - The Fastify instance to register routes on.
 * @param deps - The wallet store, the challenge store and the ENS publisher (null when ENS is off).
 */
export async function ensRoutes(app: FastifyInstance, deps: EnsRouteDeps): Promise<void> {
  app.put<{ Params: WalletParams }>('/wallets/:id/ens', async (request, reply) => {
    const outcome = await publish(deps, request);
    return reply.code(outcome.status).send(outcome.body);
  });
}

async function publish(deps: EnsRouteDeps, request: EnsRequest): Promise<Outcome> {
  const ens = deps.ens;
  if (ens === null) {
    return { status: 503, body: { error: 'ens_not_configured' } };
  }
  const parsed = ensBody.safeParse(request.body);
  if (!parsed.success) {
    return { status: 400, body: { error: 'invalid_request' } };
  }
  const { ownerAddress, challenge, signature, extensions, amberSizePct, vault } = parsed.data;
  const label = parseLabel(parsed.data.label);
  if (label === null) {
    return { status: 400, body: { error: 'invalid_label' } };
  }
  const wallet = await deps.store.get(request.params.id);
  if (wallet === null) {
    return { status: 404, body: { error: 'not_found' } };
  }
  const verified = await deps.challenges.verifyAndConsume(
    ownerAddress,
    challenge,
    signature,
    'update-ens',
  );
  if (!verified) {
    return { status: 401, body: { error: 'invalid_challenge' } };
  }
  if (!isAddressEqual(ownerAddress, wallet.ownerAddress)) {
    return { status: 403, body: { error: 'not_owner' } };
  }
  try {
    const result = await ens.publishAgent({
      walletId: wallet.id,
      wallet: wallet.address,
      owner: getAddress(wallet.ownerAddress),
      label,
      extensions,
      amberSizePct,
      vault: getAddress(vault),
      thresholds: definedThresholds(parsed.data.thresholds ?? {}),
      paused: parsed.data.paused ?? false,
      publicKey: wallet.publicKey,
      fingerprints: wallet.shareFingerprints ?? {
        server: shareFingerprint(await deps.store.loadServerShare(wallet.id)),
      },
    });
    await deps.store.setEnsName(wallet.id, result.name);
    return { status: 200, body: { name: result.name, txHash: result.txHash } };
  } catch (error) {
    if (error instanceof EnsPublishError) {
      logCause(request.log, error);
      return { status: error.status, body: { error: error.code } };
    }
    throw error;
  }
}

function definedThresholds(raw: Record<string, number | undefined>): Record<string, number> {
  return Object.fromEntries(
    Object.entries(raw).filter((entry): entry is [string, number] => entry[1] !== undefined),
  );
}

function logCause(log: FastifyBaseLogger, error: EnsPublishError): void {
  if (error.status >= 500) {
    const cause = error.cause === undefined ? 'transaction reverted' : getErrorMessage(error.cause);
    log.error(`${error.code}: ${cause}`);
  }
}
