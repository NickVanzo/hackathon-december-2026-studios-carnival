import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

const KEY_PREFIX = 'mpck_';
const KEY_BYTES = 32;

/**
 * Generates a new API key for a wallet.
 *
 * @returns The key `mpck_<base64url(32 random bytes)>`. Only its hash should be stored.
 */
export function generateApiKey(): string {
  return `${KEY_PREFIX}${randomBytes(KEY_BYTES).toString('base64url')}`;
}

/**
 * Hashes an API key for storage.
 *
 * @param key - The plaintext API key.
 * @returns The lowercase hex SHA-256 digest of the key.
 */
export function hashApiKey(key: string): string {
  return createHash('sha256').update(key, 'utf8').digest('hex');
}

/**
 * Checks a presented API key against a stored hash in constant time.
 *
 * @param key - The API key presented by the caller.
 * @param hash - The stored hash, as produced by {@link hashApiKey}.
 * @returns `true` when the key hashes to `hash`.
 */
export function apiKeyMatches(key: string, hash: string): boolean {
  const computed = Buffer.from(hashApiKey(key));
  const expected = Buffer.from(hash);
  if (computed.length !== expected.length) {
    return false;
  }
  return timingSafeEqual(computed, expected);
}
