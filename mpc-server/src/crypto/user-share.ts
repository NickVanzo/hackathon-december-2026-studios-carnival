import {
  createCipheriv,
  createDecipheriv,
  createPrivateKey,
  createPublicKey,
  diffieHellman,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
  type KeyObject,
} from 'node:crypto';

const FORMAT_VERSION = 0x01;
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const HEADER_BYTES = 1 + KEY_BYTES + IV_BYTES + TAG_BYTES;
const ALGORITHM = 'aes-256-gcm';
const HKDF_INFO = 'mpc-wallet/user-share/v1';
const HEX_PATTERN = /^(?:0x)?[0-9a-fA-F]{64}$/;
const X25519_SPKI_PREFIX = Buffer.from('302a300506032b656e032100', 'hex');
const X25519_PKCS8_PREFIX = Buffer.from('302e020100300506032b656e04220420', 'hex');

/**
 * Parses a hex-encoded X25519 public key.
 *
 * @param hex - 64 hex characters, optionally prefixed with `0x`.
 * @returns The 32-byte public key.
 * @throws {Error} When the value is not exactly 32 bytes of hex.
 */
export function parseX25519PublicKey(hex: string): Buffer {
  if (!HEX_PATTERN.test(hex)) {
    throw new Error('X25519 public key must be 32 bytes: 64 hex characters, optional 0x prefix');
  }
  return Buffer.from(hex.replace(/^0x/, ''), 'hex');
}

/**
 * Encrypts data so that only the holder of the recipient's X25519 private key can read it.
 *
 * A fresh ephemeral key pair is generated per call. The AES key is derived with HKDF-SHA256 from
 * the X25519 shared secret, salted with both public keys.
 *
 * @param recipientPublicKey - 32-byte raw X25519 public key of the recipient.
 * @param plaintext - Data to encrypt.
 * @param aad - Associated data bound to the ciphertext.
 * @returns The blob `0x01 || ephemeralPub(32) || iv(12) || tag(16) || ciphertext`.
 * @throws {Error} When the recipient public key is not 32 bytes.
 */
export function encryptForUser(
  recipientPublicKey: Buffer,
  plaintext: Uint8Array,
  aad: string,
): Buffer {
  const recipient = publicKeyFromRaw(recipientPublicKey);
  const ephemeral = generateKeyPairSync('x25519');
  const ephemeralPublicKey = rawPublicKey(ephemeral.publicKey);
  const sharedSecret = diffieHellman({ privateKey: ephemeral.privateKey, publicKey: recipient });
  const key = deriveKey(sharedSecret, ephemeralPublicKey, recipientPublicKey);
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv, { authTagLength: TAG_BYTES });
  cipher.setAAD(Buffer.from(aad, 'utf8'));
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return Buffer.concat([
    Buffer.from([FORMAT_VERSION]),
    ephemeralPublicKey,
    iv,
    cipher.getAuthTag(),
    ciphertext,
  ]);
}

/**
 * Decrypts a blob produced by {@link encryptForUser}.
 *
 * @param recipientPrivateKey - 32-byte raw X25519 private key of the recipient.
 * @param blob - The `0x01 || ephemeralPub || iv || tag || ciphertext` blob.
 * @param aad - Associated data the blob was encrypted with.
 * @returns The decrypted plaintext.
 * @throws {Error} When the private key is not 32 bytes, the blob is malformed, or authentication
 *   fails (wrong key, wrong aad, or tampered data).
 */
export function decryptForUser(recipientPrivateKey: Buffer, blob: Buffer, aad: string): Buffer {
  assertHeader(blob);
  const privateKey = privateKeyFromRaw(recipientPrivateKey);
  const recipientPublicKey = rawPublicKey(createPublicKey(privateKey));
  const ephemeralPublicKey = blob.subarray(1, 1 + KEY_BYTES);
  const sharedSecret = diffieHellman({
    privateKey,
    publicKey: publicKeyFromRaw(ephemeralPublicKey),
  });
  const key = deriveKey(sharedSecret, ephemeralPublicKey, recipientPublicKey);
  const ivStart = 1 + KEY_BYTES;
  const iv = blob.subarray(ivStart, ivStart + IV_BYTES);
  const tag = blob.subarray(ivStart + IV_BYTES, HEADER_BYTES);
  const ciphertext = blob.subarray(HEADER_BYTES);
  const decipher = createDecipheriv(ALGORITHM, key, iv, { authTagLength: TAG_BYTES });
  decipher.setAAD(Buffer.from(aad, 'utf8'));
  decipher.setAuthTag(tag);
  try {
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch {
    throw new Error('user-share decryption failed: wrong key, wrong aad, or tampered data');
  }
}

function deriveKey(
  sharedSecret: Buffer,
  ephemeralPublicKey: Buffer,
  recipientPublicKey: Buffer,
): Buffer {
  const salt = Buffer.concat([ephemeralPublicKey, recipientPublicKey]);
  return Buffer.from(hkdfSync('sha256', sharedSecret, salt, HKDF_INFO, KEY_BYTES));
}

function publicKeyFromRaw(raw: Buffer): KeyObject {
  assertRawKeyLength(raw, 'X25519 public key');
  return createPublicKey({
    key: Buffer.concat([X25519_SPKI_PREFIX, raw]),
    format: 'der',
    type: 'spki',
  });
}

function privateKeyFromRaw(raw: Buffer): KeyObject {
  assertRawKeyLength(raw, 'X25519 private key');
  return createPrivateKey({
    key: Buffer.concat([X25519_PKCS8_PREFIX, raw]),
    format: 'der',
    type: 'pkcs8',
  });
}

function rawPublicKey(publicKey: KeyObject): Buffer {
  return Buffer.from(publicKey.export({ format: 'der', type: 'spki' })).subarray(-KEY_BYTES);
}

function assertRawKeyLength(raw: Buffer, label: string): void {
  if (raw.length !== KEY_BYTES) {
    throw new Error(`${label} must be ${String(KEY_BYTES)} bytes, got ${String(raw.length)}`);
  }
}

function assertHeader(blob: Buffer): void {
  if (blob.length < HEADER_BYTES) {
    throw new Error(`user-share blob is too short: ${String(blob.length)} bytes`);
  }
  if (blob[0] !== FORMAT_VERSION) {
    throw new Error(`unsupported user-share format version: ${String(blob[0])}`);
  }
}
