import { randomBytes } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { decryptAtRest, encryptAtRest } from '#src/crypto/at-rest.ts';

const AAD = 'wallet:abc';
const PLAINTEXT = Buffer.from('secret shard bytes');

function flipBit(buffer: Buffer, index: number): Buffer {
  const copy = Buffer.from(buffer);
  const original = copy[index];
  if (original === undefined) {
    throw new Error(`index ${String(index)} out of range`);
  }
  copy[index] = original ^ 0x01;
  return copy;
}

describe('encryptAtRest / decryptAtRest', () => {
  it('round-trips plaintext with the same key and aad', () => {
    const key = randomBytes(32);
    const blob = encryptAtRest(key, PLAINTEXT, AAD);

    expect(decryptAtRest(key, blob, AAD).equals(PLAINTEXT)).toBe(true);
  });

  it('writes a version byte of 0x01 and does not contain the plaintext', () => {
    const blob = encryptAtRest(randomBytes(32), PLAINTEXT, AAD);

    expect(blob[0]).toBe(0x01);
    expect(blob.includes(PLAINTEXT)).toBe(false);
  });

  it('uses a fresh IV so equal plaintexts produce different blobs', () => {
    const key = randomBytes(32);

    expect(encryptAtRest(key, PLAINTEXT, AAD).equals(encryptAtRest(key, PLAINTEXT, AAD))).toBe(
      false,
    );
  });

  it('throws when decrypting with a different key', () => {
    const blob = encryptAtRest(randomBytes(32), PLAINTEXT, AAD);

    expect(() => decryptAtRest(randomBytes(32), blob, AAD)).toThrow();
  });

  it('throws when decrypting with a different aad', () => {
    const key = randomBytes(32);
    const blob = encryptAtRest(key, PLAINTEXT, AAD);

    expect(() => decryptAtRest(key, blob, 'wallet:other')).toThrow();
  });

  it('throws when a ciphertext bit is flipped', () => {
    const key = randomBytes(32);
    const blob = encryptAtRest(key, PLAINTEXT, AAD);
    const lastByte = blob.length - 1;

    expect(() => decryptAtRest(key, flipBit(blob, lastByte), AAD)).toThrow();
  });

  it('throws when the auth tag is flipped', () => {
    const key = randomBytes(32);
    const blob = encryptAtRest(key, PLAINTEXT, AAD);

    expect(() => decryptAtRest(key, flipBit(blob, 1 + 12), AAD)).toThrow();
  });

  it('throws on a blob with an unknown version byte', () => {
    const key = randomBytes(32);
    const blob = encryptAtRest(key, PLAINTEXT, AAD);
    const wrongVersion = Buffer.from(blob);
    wrongVersion[0] = 0x02;

    expect(() => decryptAtRest(key, wrongVersion, AAD)).toThrow(/version/);
  });

  it('throws on a blob shorter than the header', () => {
    expect(() => decryptAtRest(randomBytes(32), Buffer.from([0x01, 0x00]), AAD)).toThrow(
      /too short/,
    );
  });

  it('throws when the key is not 32 bytes', () => {
    expect(() => encryptAtRest(randomBytes(16), PLAINTEXT, AAD)).toThrow(/32 bytes/);
    expect(() => decryptAtRest(randomBytes(16), Buffer.alloc(40), AAD)).toThrow(/32 bytes/);
  });
});
