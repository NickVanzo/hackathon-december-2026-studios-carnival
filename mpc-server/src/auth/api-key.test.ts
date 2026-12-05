import { describe, expect, it } from 'vitest';

import { apiKeyMatches, generateApiKey, hashApiKey } from '#src/auth/api-key.ts';

describe('generateApiKey', () => {
  it('starts with the mpck_ prefix', () => {
    expect(generateApiKey().startsWith('mpck_')).toBe(true);
  });

  it('produces a different key on every call', () => {
    expect(generateApiKey()).not.toBe(generateApiKey());
  });

  it('contains only base64url characters after the prefix', () => {
    expect(generateApiKey()).toMatch(/^mpck_[A-Za-z0-9_-]{43}$/);
  });
});

describe('apiKeyMatches', () => {
  it('accepts the key that produced the hash', () => {
    const key = generateApiKey();

    expect(apiKeyMatches(key, hashApiKey(key))).toBe(true);
  });

  it('rejects a different key', () => {
    const hash = hashApiKey(generateApiKey());

    expect(apiKeyMatches(generateApiKey(), hash)).toBe(false);
  });

  it('rejects an empty string', () => {
    expect(apiKeyMatches('', hashApiKey(generateApiKey()))).toBe(false);
  });

  it('rejects a stored hash of the wrong length without throwing', () => {
    expect(apiKeyMatches(generateApiKey(), 'abc')).toBe(false);
  });
});

describe('hashApiKey', () => {
  it('returns a 64-character lowercase hex sha256 digest', () => {
    expect(hashApiKey('mpck_example')).toMatch(/^[0-9a-f]{64}$/);
  });

  it('is deterministic and never equals the key itself', () => {
    const key = generateApiKey();

    expect(hashApiKey(key)).toBe(hashApiKey(key));
    expect(hashApiKey(key)).not.toContain(key);
  });
});
