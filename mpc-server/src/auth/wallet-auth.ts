import { apiKeyMatches } from '#src/auth/api-key.ts';
import type { WalletRecord, WalletStore } from '#src/wallets/store.ts';

/** Stops an authenticated route with an error response. The message is a snake_case code. */
export class AuthFailure extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string) {
    super(code);
    this.name = 'AuthFailure';
    this.status = status;
    this.code = code;
  }
}

/**
 * Loads the wallet and checks the bearer API key. Runs before any session is touched.
 *
 * @throws {AuthFailure} 404 `not_found` for an unknown wallet, 401 `unauthorized` for a missing
 *   or wrong key.
 */
export async function authenticateWallet(
  store: WalletStore,
  walletId: string,
  authorization: string | undefined,
): Promise<WalletRecord> {
  const wallet = await store.get(walletId);
  if (wallet === null) {
    throw new AuthFailure(404, 'not_found');
  }
  const key = bearerKey(authorization);
  if (key === undefined || !apiKeyMatches(key, wallet.apiKeyHash)) {
    throw new AuthFailure(401, 'unauthorized');
  }
  return wallet;
}

function bearerKey(header: string | undefined): string | undefined {
  return /^Bearer (.+)$/.exec(header ?? '')?.[1];
}
