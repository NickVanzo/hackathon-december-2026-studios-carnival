import { secp256k1 } from '@noble/curves/secp256k1';
import { isAddressEqual, recoverAddress, toHex } from 'viem';
import type { Address, Hex } from 'viem';
import { publicKeyToAddress } from 'viem/accounts';

export type AssembledSignature = { r: Hex; s: Hex; yParity: 0 | 1 };

const CURVE_ORDER = secp256k1.CURVE.n;
const HALF_CURVE_ORDER = CURVE_ORDER / 2n;
const SCALAR_BYTES = 32;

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
 * recovers to the expected wallet address. The returned `s` is normalised to low-S (EIP-2).
 *
 * @param r - 32-byte signature component `r`, as produced by the MPC combine step.
 * @param s - 32-byte signature component `s`, as produced by the MPC combine step.
 * @param digest - The 32-byte hash that was signed.
 * @param expected - The wallet address the signature must recover to.
 * @returns The low-S signature with the `yParity` under which it recovers to `expected`.
 * @throws {SignatureMismatchError} When `r` or `s` is malformed, or neither recovery parity
 *   recovers to `expected`.
 */
export async function assembleSignature(
  r: Uint8Array,
  s: Uint8Array,
  digest: Hex,
  expected: Address,
): Promise<AssembledSignature> {
  const rHex = toHex(scalarFromBytes(r), { size: SCALAR_BYTES });
  const sHex = toHex(toLowS(scalarFromBytes(s)), { size: SCALAR_BYTES });
  const candidates = await Promise.all(
    ([0, 1] as const).map(async (yParity) => ({
      yParity,
      address: await recoverOrUndefined(digest, rHex, sHex, yParity),
    })),
  );
  const match = candidates.find(
    (c) => c.address !== undefined && isAddressEqual(c.address, expected),
  );
  if (match === undefined) {
    throw new SignatureMismatchError();
  }
  return { r: rHex, s: sHex, yParity: match.yParity };
}

/**
 * Parses a 32-byte big-endian scalar in the range `[1, n)`.
 *
 * @throws {SignatureMismatchError} When the length is not 32 bytes or the value is 0 or `>= n`.
 */
function scalarFromBytes(bytes: Uint8Array): bigint {
  if (bytes.length !== SCALAR_BYTES) {
    throw new SignatureMismatchError();
  }
  const value = BigInt(toHex(bytes));
  if (value === 0n || value >= CURVE_ORDER) {
    throw new SignatureMismatchError();
  }
  return value;
}

function toLowS(s: bigint): bigint {
  return s > HALF_CURVE_ORDER ? CURVE_ORDER - s : s;
}

/**
 * Recovers the address for one parity. viem throws when `r` is not the x-coordinate of a curve
 * point for that parity; that means no key can match, so it is reported as `undefined`.
 */
async function recoverOrUndefined(
  digest: Hex,
  r: Hex,
  s: Hex,
  yParity: 0 | 1,
): Promise<Address | undefined> {
  try {
    return await recoverAddress({ hash: digest, signature: { r, s, yParity } });
  } catch {
    return undefined;
  }
}
