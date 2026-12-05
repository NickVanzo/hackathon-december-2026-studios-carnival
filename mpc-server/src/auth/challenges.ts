import { randomBytes } from 'node:crypto';

import { getAddress, verifyMessage } from 'viem';
import type { Address, Hex } from 'viem';

import { CHALLENGE_TTL_MS } from '#src/constants.ts';

type PendingChallenge = {
  text: string;
  owner: Address;
  expiresAt: number;
};

const NONCE_BYTES = 16;
const NONCE_LINE = /^Nonce: ([0-9a-f]{32})$/m;

/**
 * Issues single-use wallet-creation challenges and verifies the owner's signature over them.
 *
 * A challenge is valid for {@link CHALLENGE_TTL_MS} and can be consumed exactly once, whether the
 * verification succeeds or not.
 */
export class ChallengeStore {
  readonly #now: () => number;
  readonly #pending = new Map<string, PendingChallenge>();

  /**
   * @param now - Clock in milliseconds since the epoch. Injected so tests can advance time.
   */
  constructor(now: () => number = Date.now) {
    this.#now = now;
  }

  /**
   * Issues a challenge for an owner to sign with their wallet.
   *
   * @param ownerAddress - The owner's address; any casing is accepted.
   * @returns The challenge text, which the owner must sign with EIP-191 `personal_sign`.
   * @throws {Error} When `ownerAddress` is not a valid address.
   */
  issue(ownerAddress: Address): string {
    this.#pruneExpired();
    const owner = getAddress(ownerAddress);
    const nonce = randomBytes(NONCE_BYTES).toString('hex');
    const expiresAt = this.#now() + CHALLENGE_TTL_MS;
    const text = [
      'MPC Wallet: create wallet',
      `Owner: ${owner}`,
      `Nonce: ${nonce}`,
      `Expires: ${new Date(expiresAt).toISOString()}`,
    ].join('\n');
    this.#pending.set(nonce, { text, owner, expiresAt });
    return text;
  }

  /**
   * Checks a signed challenge and consumes its nonce. The nonce is removed whenever it is found,
   * so a challenge can never be verified twice.
   *
   * @param ownerAddress - The address the challenge is claimed to belong to.
   * @param challenge - The exact challenge text that was issued.
   * @param signature - The EIP-191 signature over `challenge`.
   * @returns `true` when the text matches the issued challenge, the owner matches, the challenge
   *   has not expired, and the signature recovers to `ownerAddress`. Otherwise `false`.
   */
  async verifyAndConsume(
    ownerAddress: Address,
    challenge: string,
    signature: Hex,
  ): Promise<boolean> {
    const nonce = parseNonce(challenge);
    if (nonce === undefined) {
      return false;
    }
    const pending = this.#pending.get(nonce);
    if (pending === undefined) {
      return false;
    }
    this.#pending.delete(nonce);
    const owner = normaliseAddress(ownerAddress);
    if (owner === undefined || owner !== pending.owner) {
      return false;
    }
    if (challenge !== pending.text || this.#now() >= pending.expiresAt) {
      return false;
    }
    return signatureMatches(owner, challenge, signature);
  }

  #pruneExpired(): void {
    const now = this.#now();
    for (const [nonce, pending] of this.#pending) {
      if (now >= pending.expiresAt) {
        this.#pending.delete(nonce);
      }
    }
  }
}

function parseNonce(challenge: string): string | undefined {
  return NONCE_LINE.exec(challenge)?.[1];
}

function normaliseAddress(ownerAddress: Address): Address | undefined {
  try {
    return getAddress(ownerAddress);
  } catch {
    return undefined;
  }
}

async function signatureMatches(
  owner: Address,
  challenge: string,
  signature: Hex,
): Promise<boolean> {
  try {
    return await verifyMessage({ address: owner, message: challenge, signature });
  } catch {
    return false;
  }
}
