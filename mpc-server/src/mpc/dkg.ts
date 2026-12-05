import dkls, { type Keyshare, type Message } from '@silencelaboratories/dkls-wasm-ll-node';

import { PARTIES, THRESHOLD } from '#src/constants.ts';

const { KeygenSession } = dkls;

export type DkgResult = {
  shares: [Uint8Array, Uint8Array, Uint8Array];
  publicKey: Uint8Array;
};

/**
 * Runs a full distributed key generation for all parties in-process.
 *
 * Each party's share is returned serialised, indexed by party id, so `shares[i]` belongs to the
 * party whose id is `i`.
 *
 * @returns The three serialised keyshares and the shared 33-byte compressed public key.
 * @throws {Error} When the parties produce keyshares with different public keys.
 */
export function runDkg(): DkgResult {
  const sessions = Array.from(
    { length: PARTIES },
    (_, id) => new KeygenSession(PARTIES, THRESHOLD, id),
  );
  const round1 = sessions.map((s) => s.createFirstMessage());
  const round2 = sessions.flatMap((s, id) => s.handleMessages(notFrom(round1, id)));
  const commitments = sessions.map((s) => s.calculateChainCodeCommitment());
  const round3 = sessions.flatMap((s, id) => s.handleMessages(addressedTo(round2, id)));
  const round4 = sessions.flatMap((s, id) =>
    s.handleMessages(addressedTo(round3, id), commitments),
  );
  sessions.forEach((s, id) => s.handleMessages(notFrom(round4, id)));
  const keyshares = sessions.map((s) => s.keyshare());
  return collectResult(keyshares);
}

function collectResult(keyshares: Keyshare[]): DkgResult {
  try {
    const publicKey = Buffer.from(assertSamePublicKey(keyshares));
    const shares = keyshares.map((k) => k.toBytes());
    return { shares: toTriple(shares), publicKey };
  } finally {
    keyshares.forEach((k) => {
      k.free();
    });
  }
}

function assertSamePublicKey(keyshares: Keyshare[]): Uint8Array {
  const [first, ...rest] = keyshares.map((k) => k.publicKey);
  if (first === undefined) {
    throw new Error('DKG produced no keyshares');
  }
  if (rest.some((pk) => !Buffer.from(pk).equals(first))) {
    throw new Error('DKG parties produced keyshares with different public keys');
  }
  return first;
}

function toTriple(items: Uint8Array[]): [Uint8Array, Uint8Array, Uint8Array] {
  const [a, b, c] = items;
  if (a === undefined || b === undefined || c === undefined) {
    throw new Error(`expected ${String(PARTIES)} keyshares, got ${String(items.length)}`);
  }
  return [a, b, c];
}

/** Messages sent by every party other than `partyId` (broadcasts and point-to-point). */
function notFrom(messages: Message[], partyId: number): Message[] {
  return messages.filter((m) => m.from_id !== partyId).map((m) => m.clone());
}

/** Messages addressed to `partyId` specifically. */
function addressedTo(messages: Message[], partyId: number): Message[] {
  return messages.filter((m) => m.to_id === partyId).map((m) => m.clone());
}
