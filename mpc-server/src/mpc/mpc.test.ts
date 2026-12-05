import { secp256k1 } from '@noble/curves/secp256k1';
import dkls, { type Keyshare, type Message } from '@silencelaboratories/dkls-wasm-ll-node';
import { getAddress, hexToBytes, isAddress, keccak256, recoverAddress, toHex } from 'viem';
import type { Address, Hex } from 'viem';
import { beforeAll, describe, expect, it } from 'vitest';

import { AGENT_PARTY, CHAIN_PATH, SERVER_PARTY, USER_PARTY } from '#src/constants.ts';
import {
  assembleSignature,
  addressFromPublicKey,
  SignatureMismatchError,
} from '#src/mpc/signature.ts';
import { runDkg } from '#src/mpc/dkg.ts';
import { fromWire, toWire, wireMessageSchema } from '#src/mpc/wire.ts';

const { SignSession, Keyshare: KeyshareClass, Message: MessageClass } = dkls;

const DIGEST: Hex = keccak256(toHex('mpc-core test transaction'));
const DIGEST_BYTES = hexToBytes(DIGEST);
const TIMEOUT_MS = 20_000;
const CURVE_ORDER = secp256k1.CURVE.n;
const HALF_CURVE_ORDER = CURVE_ORDER / 2n;

type Shares = Awaited<ReturnType<typeof runDkg>>['shares'];

/** Delivers the messages from every other party, routed through the wire format. */
function notFrom(messages: Message[], partyId: number): Message[] {
  return messages.filter((m) => m.from_id !== partyId).map((m) => fromWire(toWire(m)));
}

/** Delivers the messages addressed to one party, routed through the wire format. */
function addressedTo(messages: Message[], partyId: number): Message[] {
  return messages.filter((m) => m.to_id === partyId).map((m) => fromWire(toWire(m)));
}

/** Runs a full two-party DKLs23 signing session over the given keyshare bytes. */
function signWithShares(shareA: Uint8Array, shareB: Uint8Array): { r: Uint8Array; s: Uint8Array } {
  const parties = [shareA, shareB].map((bytes) => {
    const keyshare: Keyshare = KeyshareClass.fromBytes(bytes);
    return { id: keyshare.partyId, session: new SignSession(keyshare, CHAIN_PATH) };
  });
  const round1 = parties.map((p) => p.session.createFirstMessage());
  const round2 = parties.flatMap((p) => p.session.handleMessages(notFrom(round1, p.id)));
  const round3 = parties.flatMap((p) => p.session.handleMessages(addressedTo(round2, p.id)));
  parties.forEach((p) => p.session.handleMessages(addressedTo(round3, p.id)));
  const round4 = parties.map((p) => p.session.lastMessage(DIGEST_BYTES));
  const first = parties[0];
  const [r, s] = first ? first.session.combine(notFrom(round4, first.id)) : [];
  if (r === undefined || s === undefined) {
    throw new Error('signing produced no signature');
  }
  return { r, s };
}

describe('runDkg', () => {
  let shares: Shares;
  let publicKey: Uint8Array;

  beforeAll(() => {
    ({ shares, publicKey } = runDkg());
  }, TIMEOUT_MS);

  it('returns one share per party, each bound to its party id', () => {
    shares.forEach((bytes, index) => {
      expect(KeyshareClass.fromBytes(bytes).partyId).toBe(index);
    });
  });

  it('returns a shared compressed public key that every share agrees on', () => {
    expect(publicKey).toHaveLength(33);
    shares.forEach((bytes) => {
      expect(Buffer.from(KeyshareClass.fromBytes(bytes).publicKey).equals(publicKey)).toBe(true);
    });
  });

  it('derives a checksummed wallet address from the public key', () => {
    const address = addressFromPublicKey(publicKey);
    expect(isAddress(address, { strict: true })).toBe(true);
    expect(getAddress(address)).toBe(address);
  });
});

describe('signing with DKG shares', () => {
  let shares: Shares;
  let publicKey: Uint8Array;
  let address: Address;

  beforeAll(() => {
    ({ shares, publicKey } = runDkg());
    address = addressFromPublicKey(publicKey);
  }, TIMEOUT_MS);

  async function expectRecoversToWallet(shareA: Uint8Array, shareB: Uint8Array): Promise<void> {
    const signature = signWithShares(shareA, shareB);
    const assembled = await assembleSignature(signature.r, signature.s, DIGEST, address);

    const recovered = await recoverAddress({
      hash: DIGEST,
      signature: { r: assembled.r, s: assembled.s, yParity: assembled.yParity },
    });
    expect(recovered).toBe(address);
  }

  it(
    'recovers to the wallet address when signing with server and agent shares',
    async () => {
      await expectRecoversToWallet(shares[SERVER_PARTY], shares[AGENT_PARTY]);
    },
    TIMEOUT_MS,
  );

  it(
    'recovers to the wallet address when signing with server and user shares',
    async () => {
      await expectRecoversToWallet(shares[SERVER_PARTY], shares[USER_PARTY]);
    },
    TIMEOUT_MS,
  );

  it(
    'rejects a signature that recovers to a different wallet address',
    async () => {
      const other = runDkg();
      const otherAddress = addressFromPublicKey(other.publicKey);
      const signature = signWithShares(shares[SERVER_PARTY], shares[AGENT_PARTY]);

      await expect(
        assembleSignature(signature.r, signature.s, DIGEST, otherAddress),
      ).rejects.toBeInstanceOf(SignatureMismatchError);
    },
    TIMEOUT_MS,
  );

  it(
    'normalises a high-S signature to low-S and still recovers to the wallet address',
    async () => {
      const signature = signWithShares(shares[SERVER_PARTY], shares[AGENT_PARTY]);
      const original = BigInt(toHex(signature.s));
      const highS = CURVE_ORDER - original;
      const expectedLowS = original <= HALF_CURVE_ORDER ? original : highS;

      const assembled = await assembleSignature(
        signature.r,
        hexToBytes(toHex(highS, { size: 32 })),
        DIGEST,
        address,
      );

      expect(BigInt(assembled.s)).toBe(expectedLowS);
      expect(BigInt(assembled.s)).toBeLessThanOrEqual(HALF_CURVE_ORDER);
      const recovered = await recoverAddress({
        hash: DIGEST,
        signature: { r: assembled.r, s: assembled.s, yParity: assembled.yParity },
      });
      expect(recovered).toBe(address);
    },
    TIMEOUT_MS,
  );

  it(
    'rejects r equal to zero with SignatureMismatchError',
    async () => {
      const signature = signWithShares(shares[SERVER_PARTY], shares[AGENT_PARTY]);

      await expect(
        assembleSignature(new Uint8Array(32), signature.s, DIGEST, address),
      ).rejects.toBeInstanceOf(SignatureMismatchError);
    },
    TIMEOUT_MS,
  );

  it(
    'rejects s that is not 32 bytes with SignatureMismatchError',
    async () => {
      const signature = signWithShares(shares[SERVER_PARTY], shares[AGENT_PARTY]);

      await expect(
        assembleSignature(signature.r, signature.s.subarray(0, 31), DIGEST, address),
      ).rejects.toBeInstanceOf(SignatureMismatchError);
    },
    TIMEOUT_MS,
  );

  it(
    'rejects r at or above the curve order with SignatureMismatchError',
    async () => {
      const signature = signWithShares(shares[SERVER_PARTY], shares[AGENT_PARTY]);

      await expect(
        assembleSignature(new Uint8Array(32).fill(0xff), signature.s, DIGEST, address),
      ).rejects.toBeInstanceOf(SignatureMismatchError);
    },
    TIMEOUT_MS,
  );
});

describe('wire format', () => {
  it('preserves sender, recipient and payload for point-to-point messages', () => {
    const payload = new Uint8Array([0, 1, 2, 254, 255]);
    const original = new MessageClass(payload, 1, 2);

    const restored = fromWire(toWire(original));

    expect(restored.from_id).toBe(1);
    expect(restored.to_id).toBe(2);
    expect(Buffer.from(restored.payload).equals(Buffer.from(payload))).toBe(true);
  });

  it('maps a broadcast message to a null recipient and back', () => {
    const original = new MessageClass(new Uint8Array([9, 8, 7]), 0);

    const wire = toWire(original);
    const restored = fromWire(wire);

    expect(wire.to).toBeNull();
    expect(restored.to_id).toBeUndefined();
    expect(restored.from_id).toBe(0);
  });

  it('accepts a well-formed wire message', () => {
    const parsed = wireMessageSchema.safeParse({ from: 0, to: null, payload: 'AQID' });
    expect(parsed.success).toBe(true);
  });

  it('rejects a party id outside 0 to 2', () => {
    const parsed = wireMessageSchema.safeParse({ from: 3, to: null, payload: 'AQID' });
    expect(parsed.success).toBe(false);
  });

  it('rejects a payload that is not base64', () => {
    const parsed = wireMessageSchema.safeParse({ from: 0, to: 1, payload: 'not base64!' });
    expect(parsed.success).toBe(false);
  });

  it('rejects an empty payload', () => {
    const parsed = wireMessageSchema.safeParse({ from: 0, to: 1, payload: '' });
    expect(parsed.success).toBe(false);
  });

  it('accepts a payload of exactly 200 000 characters', () => {
    const parsed = wireMessageSchema.safeParse({ from: 0, to: 1, payload: 'AAAA'.repeat(50_000) });
    expect(parsed.success).toBe(true);
  });

  it('rejects a payload longer than 200 000 characters', () => {
    const parsed = wireMessageSchema.safeParse({ from: 0, to: 1, payload: 'AAAA'.repeat(50_001) });
    expect(parsed.success).toBe(false);
  });
});
