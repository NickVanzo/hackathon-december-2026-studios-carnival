import { generateKeyPairSync } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { decryptForUser, encryptForUser, parseX25519PublicKey } from '#src/crypto/user-share.ts';

const AAD = 'wallet:abc';
const PLAINTEXT = Buffer.from('user share bytes');
const VALID_HEX = 'ab'.repeat(32);

type RawX25519Pair = { publicKey: Buffer; privateKey: Buffer };

function generateRawPair(): RawX25519Pair {
  const { publicKey, privateKey } = generateKeyPairSync('x25519');
  return {
    publicKey: Buffer.from(publicKey.export({ format: 'der', type: 'spki' })).subarray(-32),
    privateKey: Buffer.from(privateKey.export({ format: 'der', type: 'pkcs8' })).subarray(-32),
  };
}

describe('encryptForUser / decryptForUser', () => {
  it('round-trips plaintext with the recipient private key and aad', () => {
    const recipient = generateRawPair();
    const blob = encryptForUser(recipient.publicKey, PLAINTEXT, AAD);

    expect(decryptForUser(recipient.privateKey, blob, AAD).equals(PLAINTEXT)).toBe(true);
  });

  it('writes a version byte of 0x01 and does not contain the plaintext', () => {
    const recipient = generateRawPair();
    const blob = encryptForUser(recipient.publicKey, PLAINTEXT, AAD);

    expect(blob[0]).toBe(0x01);
    expect(blob.includes(PLAINTEXT)).toBe(false);
  });

  it('produces different blobs for the same plaintext', () => {
    const recipient = generateRawPair();

    expect(
      encryptForUser(recipient.publicKey, PLAINTEXT, AAD).equals(
        encryptForUser(recipient.publicKey, PLAINTEXT, AAD),
      ),
    ).toBe(false);
  });

  it('throws when decrypting with a different private key', () => {
    const recipient = generateRawPair();
    const other = generateRawPair();
    const blob = encryptForUser(recipient.publicKey, PLAINTEXT, AAD);

    expect(() => decryptForUser(other.privateKey, blob, AAD)).toThrow();
  });

  it('throws when decrypting with a different aad', () => {
    const recipient = generateRawPair();
    const blob = encryptForUser(recipient.publicKey, PLAINTEXT, AAD);

    expect(() => decryptForUser(recipient.privateKey, blob, 'wallet:other')).toThrow();
  });

  it('throws when a ciphertext byte is flipped', () => {
    const recipient = generateRawPair();
    const blob = encryptForUser(recipient.publicKey, PLAINTEXT, AAD);
    const tampered = Buffer.from(blob);
    tampered[blob.length - 1] = (tampered[blob.length - 1] ?? 0) ^ 0x01;

    expect(() => decryptForUser(recipient.privateKey, tampered, AAD)).toThrow();
  });

  it('throws on a blob with an unknown version byte', () => {
    const recipient = generateRawPair();
    const blob = encryptForUser(recipient.publicKey, PLAINTEXT, AAD);
    const wrongVersion = Buffer.from(blob);
    wrongVersion[0] = 0x02;

    expect(() => decryptForUser(recipient.privateKey, wrongVersion, AAD)).toThrow(/version/);
  });

  it('throws on a blob shorter than the header', () => {
    const recipient = generateRawPair();

    expect(() => decryptForUser(recipient.privateKey, Buffer.from([0x01]), AAD)).toThrow(
      /too short/,
    );
  });

  it('throws when the recipient public key is not 32 bytes', () => {
    expect(() => encryptForUser(Buffer.alloc(31), PLAINTEXT, AAD)).toThrow(/32 bytes/);
  });
});

describe('parseX25519PublicKey', () => {
  it('accepts 64 hex characters', () => {
    expect(parseX25519PublicKey(VALID_HEX).equals(Buffer.from(VALID_HEX, 'hex'))).toBe(true);
  });

  it('accepts a 0x-prefixed value', () => {
    expect(parseX25519PublicKey(`0x${VALID_HEX}`).equals(Buffer.from(VALID_HEX, 'hex'))).toBe(true);
  });

  it('rejects 62 hex characters', () => {
    expect(() => parseX25519PublicKey('ab'.repeat(31))).toThrow(/32 bytes/);
  });

  it('rejects 66 hex characters', () => {
    expect(() => parseX25519PublicKey('ab'.repeat(33))).toThrow(/32 bytes/);
  });

  it('rejects non-hex characters', () => {
    expect(() => parseX25519PublicKey(`zz${'ab'.repeat(31)}`)).toThrow(/32 bytes/);
  });

  it('rejects an empty string', () => {
    expect(() => parseX25519PublicKey('')).toThrow(/32 bytes/);
  });
});
