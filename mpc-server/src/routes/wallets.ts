import { randomUUID } from 'node:crypto';

import type { FastifyInstance } from 'fastify';
import { getAddress, toHex } from 'viem';
import type { Address, Hex } from 'viem';
import { z } from 'zod';

import { hashApiKey, generateApiKey } from '#src/auth/api-key.ts';
import type { ChallengeStore } from '#src/auth/challenges.ts';
import { AGENT_PARTY, SERVER_PARTY, USER_PARTY } from '#src/constants.ts';
import { encryptForUser, parseX25519PublicKey } from '#src/crypto/user-share.ts';
import { shareFingerprint } from '#src/ens/gate.ts';
import { addressFromPublicKey } from '#src/mpc/signature.ts';
import { runDkg } from '#src/mpc/dkg.ts';
import { addressSchema } from '#src/routes/auth.ts';
import { WalletStore, type WalletRecord } from '#src/wallets/store.ts';

export type AgentCredentials = {
  walletId: string;
  address: Address;
  apiKey: string;
  keyshare: string;
};

export type WalletSummary = {
  walletId: string;
  address: Address;
  createdAt: string;
  /** Present once the agent's ENS records have been published. */
  ensName?: string;
};

export type WalletRouteDeps = {
  store: WalletStore;
  challenges: ChallengeStore;
  now: () => number;
};

const HEX_SIGNATURE_PATTERN = /^0x[0-9a-fA-F]+$/;

export const hexSignatureSchema = z.custom<Hex>(
  (value) => typeof value === 'string' && HEX_SIGNATURE_PATTERN.test(value),
);

const createWalletBody = z.strictObject({
  ownerAddress: addressSchema,
  challenge: z.string().max(1024),
  signature: hexSignatureSchema,
  userEncryptionPublicKey: z.string(),
});

const listWalletsQuery = z.strictObject({ owner: addressSchema });

/**
 * Registers the wallet routes: `POST /wallets` to create and `GET /wallets` to list by owner.
 *
 * @param app - The Fastify instance to register routes on.
 * @param deps - Stores and clock used by the creation ceremony.
 */
export async function walletRoutes(app: FastifyInstance, deps: WalletRouteDeps): Promise<void> {
  app.get('/wallets', async (request, reply) => {
    const parsed = listWalletsQuery.safeParse(request.query);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'invalid_request' });
    }
    const records = await deps.store.listByOwner(getAddress(parsed.data.owner));
    return reply.code(200).send({ wallets: records.map(toWalletSummary) });
  });

  app.post('/wallets', async (request, reply) => {
    const parsed = createWalletBody.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'invalid_request' });
    }
    const { ownerAddress, challenge, signature, userEncryptionPublicKey } = parsed.data;
    const userPublicKey = parseUserPublicKey(userEncryptionPublicKey);
    if (userPublicKey === undefined) {
      return reply.code(400).send({ error: 'invalid_request' });
    }
    const verified = await deps.challenges.verifyAndConsume(ownerAddress, challenge, signature);
    if (!verified) {
      return reply.code(401).send({ error: 'invalid_challenge' });
    }
    const credentials = await createWallet(deps, getAddress(ownerAddress), userPublicKey);
    return reply.code(201).send({
      walletId: credentials.walletId,
      address: credentials.address,
      agentCredentials: credentials,
    });
  });
}

function toWalletSummary(record: WalletRecord): WalletSummary {
  const summary: WalletSummary = {
    walletId: record.id,
    address: record.address,
    createdAt: record.createdAt,
  };
  if (record.ensName !== undefined) {
    summary.ensName = record.ensName;
  }
  return summary;
}

function parseUserPublicKey(raw: string): Buffer | undefined {
  try {
    return parseX25519PublicKey(raw);
  } catch {
    return undefined;
  }
}

async function createWallet(
  deps: WalletRouteDeps,
  ownerAddress: Address,
  userPublicKey: Buffer,
): Promise<AgentCredentials> {
  const walletId = randomUUID();
  const dkg = runDkg();
  const address = addressFromPublicKey(dkg.publicKey);
  const apiKey = generateApiKey();
  const record: WalletRecord = {
    id: walletId,
    ownerAddress,
    address,
    publicKey: toHex(dkg.publicKey),
    apiKeyHash: hashApiKey(apiKey),
    createdAt: new Date(deps.now()).toISOString(),
    shareFingerprints: {
      server: shareFingerprint(dkg.shares[SERVER_PARTY]),
      agent: shareFingerprint(dkg.shares[AGENT_PARTY]),
      owner: shareFingerprint(dkg.shares[USER_PARTY]),
    },
  };
  const userShareEncrypted = encryptForUser(userPublicKey, dkg.shares[USER_PARTY], walletId);
  await deps.store.save(record, dkg.shares[SERVER_PARTY], userShareEncrypted);
  return {
    walletId,
    address,
    apiKey,
    keyshare: Buffer.from(dkg.shares[AGENT_PARTY]).toString('base64'),
  };
}
