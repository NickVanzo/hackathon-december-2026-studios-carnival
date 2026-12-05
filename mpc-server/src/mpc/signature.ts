import { secp256k1 } from '@noble/curves/secp256k1';
import { isAddressEqual, recoverAddress, toHex } from 'viem';
import type { Address, Hex } from 'viem';
import { publicKeyToAddress } from 'viem/accounts';

export type AssembledSignature = { r: Hex; s: Hex; yParity: 0 | 1 };

/** Thrown when a signature does not recover to the expected wallet address. */
export class SignatureMismatchError extends Error {
  constructor() {
    super('signature does not recover to the expected wallet address');
    this.name = 'SignatureMismatchError';
  }
}

/**
 * Derives the Ethereum address controlled by a compressed secp256k1 public key.
 *
 * @param compressed - 33-byte SEC1 compressed public key.
 * @returns The checksummed address.
 * @throws {Error} When the bytes are not a valid secp256k1 point.
 */
export function addressFromPublicKey(compressed: Uint8Array): Address {
  const uncompressed = secp256k1.ProjectivePoint.fromHex(compressed).toRawBytes(false);
  return publicKeyToAddress(toHex(uncompressed));
}

/**
 * Attaches the recovery parity to an MPC-produced `(r, s)` pair, checking that the result
 * recovers to the expected wallet address.
 *
 * @param r - 32-byte signature component `r`.
 * @param s - 32-byte signature component `s`.
 * @param digest - The 32-byte hash that was signed.
 * @param expected - The wallet address the signature must recover to.
 * @returns The signature with the `yParity` under which it recovers to `expected`.
 * @throws {SignatureMismatchError} When neither recovery parity recovers to `expected`.
 */
export async function assembleSignature(
  r: Uint8Array,
  s: Uint8Array,
  digest: Hex,
  expected: Address,
): Promise<AssembledSignature> {
  const rHex = toHex(r);
  const sHex = toHex(s);
  const candidates = await Promise.all(
    ([0, 1] as const).map(async (yParity) => ({
      yParity,
      address: await recoverAddress({ hash: digest, signature: { r: rHex, s: sHex, yParity } }),
    })),
  );
  const match = candidates.find((c) => isAddressEqual(c.address, expected));
  if (match === undefined) {
    throw new SignatureMismatchError();
  }
  return { r: rHex, s: sHex, yParity: match.yParity };
}
