import { z } from 'zod';
import { getAddress, isAddress, keccak256, serializeTransaction } from 'viem';
import type { Hex, TransactionSerialized, TransactionSerializable } from 'viem';

const MAX_DECIMAL_LENGTH = 78;
const UINT256_MAX = 2n ** 256n - 1n;
const DECIMAL_PATTERN = /^(0|[1-9]\d*)$/;
const HEX_DATA_PATTERN = /^0x([0-9a-fA-F]{2})*$/;

const uint256Decimal = z
  .string()
  .max(MAX_DECIMAL_LENGTH)
  .regex(DECIMAL_PATTERN)
  .transform((value) => BigInt(value))
  .refine((value) => value <= UINT256_MAX);

const addressField = z
  .string()
  .refine((value) => isAddress(value))
  .transform((value) => getAddress(value));

const hexData = z.custom<Hex>((value) => typeof value === 'string' && HEX_DATA_PATTERN.test(value));

const baseShape = {
  chainId: z.int().positive(),
  nonce: z.int().nonnegative(),
  to: addressField.optional(),
  value: uint256Decimal,
  gas: uint256Decimal,
  data: hexData.optional(),
};

const eip1559Schema = z.strictObject({
  ...baseShape,
  type: z.literal('eip1559'),
  maxFeePerGas: uint256Decimal,
  maxPriorityFeePerGas: uint256Decimal,
});

const legacySchema = z.strictObject({
  ...baseShape,
  type: z.literal('legacy'),
  gasPrice: uint256Decimal,
});

/** Validates the JSON form of an unsigned transaction and converts amounts to bigint. */
export const unsignedTransactionSchema = z.discriminatedUnion('type', [
  eip1559Schema,
  legacySchema,
]);

/** The JSON shape accepted for an unsigned transaction, before parsing. */
export type UnsignedTransactionJson = z.input<typeof unsignedTransactionSchema>;

/**
 * Parses and validates an unsigned transaction supplied as JSON.
 *
 * @param json - Untrusted input, expected to match {@link UnsignedTransactionJson}.
 * @returns The transaction with amounts as bigint and the recipient checksummed.
 * @throws {ZodError} When the input does not match the schema.
 */
export function parseTransaction(json: unknown): TransactionSerializable {
  return unsignedTransactionSchema.parse(json);
}

/**
 * Computes the digest that a wallet signs for an unsigned transaction.
 *
 * @param tx - A transaction as returned by {@link parseTransaction}.
 * @returns `keccak256` of the unsigned RLP encoding.
 */
export function transactionDigest(tx: TransactionSerializable): Hex {
  return keccak256(serializeTransaction(tx));
}

/**
 * Serialises a transaction together with its signature, ready for broadcast.
 *
 * @param tx - The unsigned transaction that was signed.
 * @param sig - The signature components, with `yParity` as the recovery bit.
 * @returns The signed transaction as a hex-encoded RLP (or typed envelope) string.
 */
export function serializeSigned(
  tx: TransactionSerializable,
  sig: { r: Hex; s: Hex; yParity: 0 | 1 },
): TransactionSerialized {
  if (tx.type === 'legacy') {
    // viem expects the legacy `v` and applies the EIP-155 chain offset from `tx.chainId` itself.
    return serializeTransaction(tx, { r: sig.r, s: sig.s, v: 27n + BigInt(sig.yParity) });
  }
  return serializeTransaction(tx, { r: sig.r, s: sig.s, yParity: sig.yParity });
}
