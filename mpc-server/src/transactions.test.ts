import { describe, expect, it } from 'vitest';
import { ZodError } from 'zod';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { keccak256, parseSignature, recoverTransactionAddress, serializeTransaction } from 'viem';

import {
  parseTransaction,
  serializeSigned,
  transactionDigest,
  type UnsignedTransactionJson,
} from '#src/transactions.ts';

const RECIPIENT = '0x9858effd232b4033e47d90003d41ec34ecaeda94';

const EIP1559_JSON: UnsignedTransactionJson = {
  type: 'eip1559',
  chainId: 1,
  nonce: 7,
  to: RECIPIENT,
  value: '1000000000000000000',
  gas: '21000',
  maxFeePerGas: '30000000000',
  maxPriorityFeePerGas: '1000000000',
  data: '0xdeadbeef',
};

const LEGACY_JSON: UnsignedTransactionJson = {
  type: 'legacy',
  chainId: 137,
  nonce: 0,
  value: '0',
  gas: '21000',
  gasPrice: '45000000000',
};

function withField(base: object, key: string, value: unknown): unknown {
  return { ...base, [key]: value };
}

function without(base: object, key: string): unknown {
  const copy: Record<string, unknown> = { ...base };
  delete copy[key];
  return copy;
}

describe('parseTransaction', () => {
  it('parses a valid eip1559 transaction into bigint amounts and a checksummed recipient', () => {
    const tx = parseTransaction(EIP1559_JSON);

    expect(tx).toMatchObject({
      type: 'eip1559',
      chainId: 1,
      nonce: 7,
      to: '0x9858EfFD232B4033E47d90003D41EC34EcaEda94',
      value: 1_000_000_000_000_000_000n,
      gas: 21_000n,
      maxFeePerGas: 30_000_000_000n,
      maxPriorityFeePerGas: 1_000_000_000n,
      data: '0xdeadbeef',
    });
  });

  it('parses a valid legacy transaction without a recipient or data', () => {
    const tx = parseTransaction(LEGACY_JSON);

    expect(tx).toMatchObject({
      type: 'legacy',
      chainId: 137,
      nonce: 0,
      value: 0n,
      gas: 21_000n,
      gasPrice: 45_000_000_000n,
    });
    expect(tx).not.toHaveProperty('to');
  });

  it('accepts the largest uint256 value', () => {
    const max = (2n ** 256n - 1n).toString();
    const tx = parseTransaction(withField(EIP1559_JSON, 'value', max));

    expect(tx).toMatchObject({ value: 2n ** 256n - 1n });
  });

  it.each([
    ['a missing chainId', without(EIP1559_JSON, 'chainId')],
    ['a negative value', withField(EIP1559_JSON, 'value', '-1')],
    ['a fractional value', withField(EIP1559_JSON, 'value', '1.5')],
    ['an unknown transaction type', withField(EIP1559_JSON, 'type', 'eip4844')],
    ['a value with leading zeros', withField(EIP1559_JSON, 'value', '01')],
    ['a value above uint256', withField(EIP1559_JSON, 'value', (2n ** 256n).toString())],
    ['a value longer than 78 characters', withField(EIP1559_JSON, 'value', '1'.repeat(79))],
    ['a negative nonce', withField(EIP1559_JSON, 'nonce', -1)],
    ['a non-integer nonce', withField(EIP1559_JSON, 'nonce', 1.5)],
    ['a zero chainId', withField(EIP1559_JSON, 'chainId', 0)],
    ['a malformed recipient', withField(EIP1559_JSON, 'to', '0x1234')],
    [
      'a recipient with a bad checksum',
      withField(EIP1559_JSON, 'to', RECIPIENT.replace('9858e', '9858E')),
    ],
    ['odd-length calldata', withField(EIP1559_JSON, 'data', '0xabc')],
    ['calldata without a 0x prefix', withField(EIP1559_JSON, 'data', 'deadbeef')],
    ['an unknown extra key', withField(EIP1559_JSON, 'from', RECIPIENT)],
    ['a legacy transaction carrying fee fields', withField(LEGACY_JSON, 'maxFeePerGas', '1')],
    ['a legacy transaction missing gasPrice', without(LEGACY_JSON, 'gasPrice')],
    ['a non-object input', 'not a transaction'],
  ])('throws ZodError for %s', (_label, input) => {
    expect(() => parseTransaction(input)).toThrow(ZodError);
  });
});

describe('transactionDigest', () => {
  it.each([
    ['eip1559', EIP1559_JSON],
    ['legacy', LEGACY_JSON],
  ])('equals keccak256 of the serialised %s transaction', (_label, json) => {
    const tx = parseTransaction(json);

    expect(transactionDigest(tx)).toBe(keccak256(serializeTransaction(tx)));
  });
});

describe('serializeSigned', () => {
  it.each([
    ['eip1559', EIP1559_JSON],
    ['legacy', LEGACY_JSON],
  ])('produces a %s transaction that recovers to the signing account', async (_label, json) => {
    const tx = parseTransaction(json);
    const account = privateKeyToAccount(generatePrivateKey());
    const signature = parseSignature(await account.sign({ hash: transactionDigest(tx) }));

    const yParity = signature.yParity === 1 ? 1 : 0;

    const signed = serializeSigned(tx, { r: signature.r, s: signature.s, yParity });

    expect(await recoverTransactionAddress({ serializedTransaction: signed })).toBe(
      account.address,
    );
  });
});
