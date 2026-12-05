import { generateKeyPairSync, type webcrypto } from 'node:crypto';

import type { FastifyInstance } from 'fastify';
import { toHex } from 'viem';
import type { Address } from 'viem';
import { generatePrivateKey, privateKeyToAccount, type LocalAccount } from 'viem/accounts';

import type { AgentCredentials } from '#src/routes/wallets.ts';

export type CreatedWallet = {
  walletId: string;
  address: Address;
  agentCredentials: AgentCredentials;
  userPrivateKey: Buffer;
  owner: Address;
};

type WalletResponse = {
  walletId: string;
  address: Address;
  agentCredentials: AgentCredentials;
};

/**
 * Runs the full wallet creation ceremony against an app: issues a challenge, signs it with a
 * fresh owner account, and posts a freshly generated X25519 user key.
 *
 * @param app - The application under test.
 * @param account - Owner account that signs the challenge; a fresh random account by default.
 * @returns The created wallet, the owner address, and the user's X25519 private key.
 * @throws {Error} When the server does not answer 201.
 */
export async function createWallet(
  app: FastifyInstance,
  account: LocalAccount = privateKeyToAccount(generatePrivateKey()),
): Promise<CreatedWallet> {
  const { publicKey, privateKey } = generateKeyPairSync('x25519');
  const userPrivateKey = jwkField(privateKey.export({ format: 'jwk' }), 'd');
  const userPublicKey = jwkField(publicKey.export({ format: 'jwk' }), 'x');

  const challengeResponse = await app.inject({
    method: 'POST',
    url: '/auth/challenge',
    payload: { ownerAddress: account.address },
  });
  const { challenge } = challengeResponse.json<{ challenge: string }>();
  const signature = await account.signMessage({ message: challenge });

  const response = await app.inject({
    method: 'POST',
    url: '/wallets',
    payload: {
      ownerAddress: account.address,
      challenge,
      signature,
      userEncryptionPublicKey: toHex(userPublicKey),
    },
  });
  if (response.statusCode !== 201) {
    throw new Error(`wallet creation failed with HTTP ${String(response.statusCode)}`);
  }
  const body = response.json<WalletResponse>();
  return {
    walletId: body.walletId,
    address: body.address,
    agentCredentials: body.agentCredentials,
    userPrivateKey,
    owner: account.address,
  };
}

function jwkField(jwk: webcrypto.JsonWebKey, field: 'd' | 'x'): Buffer {
  const value = jwk[field];
  if (value === undefined) {
    throw new Error(`exported X25519 JWK is missing field "${field}"`);
  }
  return Buffer.from(value, 'base64url');
}
