import { describe, expect, it } from 'vitest';
import { privateKeyToAccount, generatePrivateKey } from 'viem/accounts';
import type { Address, Hex } from 'viem';

import { ChallengeStore } from '#src/auth/challenges.ts';
import { CHALLENGE_TTL_MS } from '#src/constants.ts';

type Clock = { now: number; read: () => number };

function makeClock(start = 1_700_000_000_000): Clock {
  const clock: Clock = {
    now: start,
    read: () => clock.now,
  };
  return clock;
}

function newAccount() {
  return privateKeyToAccount(generatePrivateKey());
}

async function signChallenge(
  signer: ReturnType<typeof newAccount>,
  challenge: string,
): Promise<Hex> {
  return signer.signMessage({ message: challenge });
}

describe('ChallengeStore.issue', () => {
  it('produces the challenge text with owner, nonce and expiry lines', () => {
    const clock = makeClock();
    const owner = newAccount().address;
    const challenge = new ChallengeStore(clock.read).issue(owner);

    const expires = new Date(clock.now + CHALLENGE_TTL_MS).toISOString();
    expect(challenge).toMatch(/^MPC Wallet: create wallet\nOwner: 0x[0-9a-fA-F]{40}\n/);
    expect(challenge).toMatch(/\nNonce: [0-9a-f]{32}\n/);
    expect(challenge.endsWith(`\nExpires: ${expires}`)).toBe(true);
  });

  it('issues a different nonce on every call', () => {
    const store = new ChallengeStore(makeClock().read);
    const owner = newAccount().address;

    expect(store.issue(owner)).not.toBe(store.issue(owner));
  });

  it('writes the owner as a checksummed address', () => {
    const owner = newAccount().address;
    const challenge = new ChallengeStore(makeClock().read).issue(owner.toLowerCase() as Address);

    expect(challenge).toContain(`Owner: ${owner}\n`);
  });
});

describe('ChallengeStore.verifyAndConsume', () => {
  it('accepts a signature over an issued challenge', async () => {
    const store = new ChallengeStore(makeClock().read);
    const signer = newAccount();
    const challenge = store.issue(signer.address);
    const signature = await signChallenge(signer, challenge);

    expect(await store.verifyAndConsume(signer.address, challenge, signature)).toBe(true);
  });

  it('rejects the same challenge a second time', async () => {
    const store = new ChallengeStore(makeClock().read);
    const signer = newAccount();
    const challenge = store.issue(signer.address);
    const signature = await signChallenge(signer, challenge);
    await store.verifyAndConsume(signer.address, challenge, signature);

    expect(await store.verifyAndConsume(signer.address, challenge, signature)).toBe(false);
  });

  it('rejects a signature made by a different account', async () => {
    const store = new ChallengeStore(makeClock().read);
    const signer = newAccount();
    const challenge = store.issue(signer.address);
    const intruder = newAccount();
    const signature = await signChallenge(intruder, challenge);

    expect(await store.verifyAndConsume(signer.address, challenge, signature)).toBe(false);
  });

  it('rejects a challenge once the clock passes the TTL', async () => {
    const clock = makeClock();
    const store = new ChallengeStore(clock.read);
    const signer = newAccount();
    const challenge = store.issue(signer.address);
    const signature = await signChallenge(signer, challenge);
    clock.now += CHALLENGE_TTL_MS + 1;

    expect(await store.verifyAndConsume(signer.address, challenge, signature)).toBe(false);
  });

  it('accepts a lowercase owner address when the challenge was issued for it', async () => {
    const store = new ChallengeStore(makeClock().read);
    const signer = newAccount();
    const challenge = store.issue(signer.address.toLowerCase() as Address);
    const signature = await signChallenge(signer, challenge);

    expect(await store.verifyAndConsume(signer.address, challenge, signature)).toBe(true);
  });

  it('rejects a challenge verified as a different owner than it was issued for', async () => {
    const store = new ChallengeStore(makeClock().read);
    const ownerA = newAccount();
    const ownerB = newAccount();
    const challenge = store.issue(ownerA.address);
    const signature = await signChallenge(ownerA, challenge);

    expect(await store.verifyAndConsume(ownerB.address, challenge, signature)).toBe(false);
  });

  it('rejects a challenge whose text was altered after issue', async () => {
    const store = new ChallengeStore(makeClock().read);
    const signer = newAccount();
    const challenge = store.issue(signer.address);
    const signature = await signChallenge(signer, challenge);
    const tampered = challenge.replace('create wallet', 'drain wallet');

    expect(await store.verifyAndConsume(signer.address, tampered, signature)).toBe(false);
  });

  it('rejects a challenge that was never issued', async () => {
    const store = new ChallengeStore(makeClock().read);
    const signer = newAccount();
    const forged = `MPC Wallet: create wallet\nOwner: ${signer.address}\nNonce: ${'a'.repeat(32)}\nExpires: 2100-01-01T00:00:00.000Z`;
    const signature = await signChallenge(signer, forged);

    expect(await store.verifyAndConsume(signer.address, forged, signature)).toBe(false);
  });

  it('rejects a challenge text without a nonce line', async () => {
    const store = new ChallengeStore(makeClock().read);
    const signer = newAccount();
    const signature = await signChallenge(signer, 'hello');

    expect(await store.verifyAndConsume(signer.address, 'hello', signature)).toBe(false);
  });

  it('returns false instead of throwing for a malformed owner address', async () => {
    const store = new ChallengeStore(makeClock().read);
    const signer = newAccount();
    const challenge = store.issue(signer.address);
    const signature = await signChallenge(signer, challenge);

    expect(await store.verifyAndConsume('0xnot-an-address' as Address, challenge, signature)).toBe(
      false,
    );
  });

  it('returns false instead of throwing for a malformed signature', async () => {
    const store = new ChallengeStore(makeClock().read);
    const signer = newAccount();
    const challenge = store.issue(signer.address);

    expect(await store.verifyAndConsume(signer.address, challenge, '0x1234')).toBe(false);
  });

  it('consumes the nonce even when the signature is wrong', async () => {
    const store = new ChallengeStore(makeClock().read);
    const signer = newAccount();
    const challenge = store.issue(signer.address);
    const wrong = await signChallenge(newAccount(), challenge);
    const right = await signChallenge(signer, challenge);
    await store.verifyAndConsume(signer.address, challenge, wrong);

    expect(await store.verifyAndConsume(signer.address, challenge, right)).toBe(false);
  });
});

describe('ChallengeStore purposes', () => {
  it('names the ENS purpose on the first line', () => {
    const challenge = new ChallengeStore(makeClock().read).issue(
      newAccount().address,
      'update-ens',
    );

    expect(challenge).toMatch(/^MPC Wallet: update ENS records\nOwner: /);
  });

  it('accepts a challenge only for the purpose it was issued for', async () => {
    const store = new ChallengeStore(makeClock().read);
    const signer = newAccount();
    const forEns = store.issue(signer.address, 'update-ens');
    const forWallet = store.issue(signer.address);

    expect(
      await store.verifyAndConsume(signer.address, forEns, await signChallenge(signer, forEns)),
    ).toBe(false);
    expect(
      await store.verifyAndConsume(
        signer.address,
        forWallet,
        await signChallenge(signer, forWallet),
        'update-ens',
      ),
    ).toBe(false);
  });

  it('accepts an ENS challenge for the ENS purpose', async () => {
    const store = new ChallengeStore(makeClock().read);
    const signer = newAccount();
    const challenge = store.issue(signer.address, 'update-ens');
    const signature = await signChallenge(signer, challenge);

    expect(await store.verifyAndConsume(signer.address, challenge, signature, 'update-ens')).toBe(
      true,
    );
  });
});
