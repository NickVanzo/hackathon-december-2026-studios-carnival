import { randomUUID } from 'node:crypto';

import type { Address, Hex, TransactionSerializable } from 'viem';

import { MAX_SESSIONS_PER_WALLET, SESSION_TTL_MS } from '#src/constants.ts';

export type SessionState = {
  walletId: string;
  address: Address;
  digest: Hex;
  transaction: TransactionSerializable;
  stage: 'awaiting_presign' | 'awaiting_finalize';
  session: Uint8Array;
};

type Entry = {
  walletId: string;
  expiresAt: number;
  /** `null` while a request holds the session, or after it has been consumed. */
  state: SessionState | null;
};

/**
 * In-memory store for two-party signing sessions.
 *
 * A session is held by at most one request at a time: `take` removes its state and `put` returns
 * it. A session that is taken and never put back is gone, so a pre-signature cannot be reused.
 * Every session expires `SESSION_TTL_MS` after creation, regardless of how often it was put back.
 */
export class SignSessionStore {
  readonly #now: () => number;
  readonly #entries = new Map<string, Entry>();

  /**
   * @param now - Clock in milliseconds; injected so tests can move time forward.
   */
  constructor(now: () => number = Date.now) {
    this.#now = now;
  }

  /**
   * Reports whether the wallet has room for another live session.
   *
   * @param walletId - The wallet that would own the session.
   * @returns `false` when the wallet already has `MAX_SESSIONS_PER_WALLET` live sessions.
   */
  canCreate(walletId: string): boolean {
    this.#pruneExpired();
    return this.#countFor(walletId) < MAX_SESSIONS_PER_WALLET;
  }

  /**
   * Stores a new session.
   *
   * @param state - The initial state of the session.
   * @returns A random session id, or `null` when the wallet is at its session cap.
   */
  create(state: SessionState): string | null {
    if (!this.canCreate(state.walletId)) {
      return null;
    }
    const id = randomUUID();
    this.#entries.set(id, {
      walletId: state.walletId,
      expiresAt: this.#now() + SESSION_TTL_MS,
      state,
    });
    return id;
  }

  /**
   * Removes a session's state from the store so that the caller can advance it.
   *
   * @param id - The session id.
   * @param walletId - When given, the session is only returned if it belongs to this wallet.
   * @returns The session state, or `null` when the id is unknown, expired, already taken, or
   *   belongs to another wallet.
   */
  take(id: string, walletId?: string): SessionState | null {
    this.#pruneExpired();
    const entry = this.#entries.get(id);
    if (entry === undefined || entry.state === null) {
      return null;
    }
    if (walletId !== undefined && entry.walletId !== walletId) {
      return null;
    }
    const { state } = entry;
    entry.state = null;
    return state;
  }

  /**
   * Returns a taken session to the store with its advanced state. Does nothing when the session
   * has expired in the meantime, so the caller's next request finds nothing.
   *
   * @param id - The session id that was taken.
   * @param state - The advanced state.
   */
  put(id: string, state: SessionState): void {
    this.#pruneExpired();
    const entry = this.#entries.get(id);
    if (entry === undefined) {
      return;
    }
    entry.state = state;
  }

  #pruneExpired(): void {
    const now = this.#now();
    for (const [id, entry] of this.#entries) {
      if (entry.expiresAt <= now) {
        this.#entries.delete(id);
      }
    }
  }

  #countFor(walletId: string): number {
    let count = 0;
    for (const entry of this.#entries.values()) {
      if (entry.walletId === walletId) {
        count += 1;
      }
    }
    return count;
  }
}
