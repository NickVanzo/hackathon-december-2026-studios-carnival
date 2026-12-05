import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

const FORMAT_VERSION = 0x01;
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const HEADER_BYTES = 1 + IV_BYTES + TAG_BYTES;
const ALGORITHM = 'aes-256-gcm';

/**
 * Encrypts data for storage with AES-256-GCM under a random IV.
 *
 * @param key - 32-byte AES-256 key.
 * @param plaintext - Data to encrypt.
 * @param aad - Associated data bound to the ciphertext (e.g. the record it belongs to).
 * @returns The blob `0x01 || iv(12) || tag(16) || ciphertext`.
 * @throws {Error} When the key is not 32 bytes.
 */
export function encryptAtRest(key: Buffer, plaintext: Uint8Array, aad: string): Buffer {
  assertKeyLength(key);
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv, { authTagLength: TAG_BYTES });
  cipher.setAAD(Buffer.from(aad, 'utf8'));
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return Buffer.concat([Buffer.from([FORMAT_VERSION]), iv, cipher.getAuthTag(), ciphertext]);
}

/**
 * Decrypts a blob produced by {@link encryptAtRest}.
 *
 * @param key - 32-byte AES-256 key the blob was encrypted with.
 * @param blob - The `0x01 || iv || tag || ciphertext` blob.
 * @param aad - Associated data the blob was encrypted with.
 * @returns The decrypted plaintext.
 * @throws {Error} When the key is not 32 bytes, the blob is malformed, or authentication fails
 *   (wrong key, wrong aad, or tampered data).
 */
export function decryptAtRest(key: Buffer, blob: Buffer, aad: string): Buffer {
  assertKeyLength(key);
  assertHeader(blob);
  const iv = blob.subarray(1, 1 + IV_BYTES);
  const tag = blob.subarray(1 + IV_BYTES, HEADER_BYTES);
  const ciphertext = blob.subarray(HEADER_BYTES);
  const decipher = createDecipheriv(ALGORITHM, key, iv, { authTagLength: TAG_BYTES });
  decipher.setAAD(Buffer.from(aad, 'utf8'));
  decipher.setAuthTag(tag);
  try {
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch {
    throw new Error('at-rest decryption failed: wrong key, wrong aad, or tampered data');
  }
}

function assertKeyLength(key: Buffer): void {
  if (key.length !== KEY_BYTES) {
    throw new Error(`at-rest key must be ${String(KEY_BYTES)} bytes, got ${String(key.length)}`);
  }
}

function assertHeader(blob: Buffer): void {
  if (blob.length < HEADER_BYTES) {
    throw new Error(`at-rest blob is too short: ${String(blob.length)} bytes`);
  }
  if (blob[0] !== FORMAT_VERSION) {
    throw new Error(`unsupported at-rest format version: ${String(blob[0])}`);
  }
}
