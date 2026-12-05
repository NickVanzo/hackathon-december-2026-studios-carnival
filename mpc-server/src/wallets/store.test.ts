import { randomBytes, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getAddress, toHex, type Address, type Hex } from 'viem';

import { WalletNotFoundError, WalletStore, type WalletRecord } from '#src/wallets/store.ts';

const SERVER_SHARE = Buffer.from('server shard bytes: do not leak me');
const USER_SHARE_ENCRYPTED = Buffer.from('opaque user share blob');
const FILE_MODE_MASK = 0o777;

function makeRecord(id: string = randomUUID()): WalletRecord {
  return {
    id,
    ownerAddress: toHex(Buffer.alloc(20, 1)),
    address: toHex(Buffer.alloc(20, 2)),
    publicKey: toHex(Buffer.alloc(33, 3)) as Hex,
    apiKeyHash: 'a'.repeat(64),
    createdAt: '2026-12-05T10:00:00.000Z',
  };
}

function recordFor(owner: Address, createdAt: string): WalletRecord {
  return { ...makeRecord(), ownerAddress: owner, createdAt };
}

describe('WalletStore', () => {
  let tmpRoot: string;
  let dataDir: string;
  let masterKey: Buffer;
  let store: WalletStore;

  beforeEach(async () => {
    tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'mpc-store-'));
    dataDir = path.join(tmpRoot, 'data');
    masterKey = randomBytes(32);
    store = new WalletStore(dataDir, masterKey);
  });

  afterEach(async () => {
    await rm(tmpRoot, { recursive: true, force: true });
  });

  it('returns an equal record from get after save', async () => {
    const record = makeRecord();
    await store.save(record, SERVER_SHARE, USER_SHARE_ENCRYPTED);

    expect(await store.get(record.id)).toEqual(record);
  });

  it('returns the original server share bytes from loadServerShare', async () => {
    const record = makeRecord();
    await store.save(record, SERVER_SHARE, USER_SHARE_ENCRYPTED);

    const loaded = await store.loadServerShare(record.id);

    expect(Buffer.from(loaded).equals(SERVER_SHARE)).toBe(true);
  });

  it('does not write the server share in plaintext', async () => {
    const record = makeRecord();
    await store.save(record, SERVER_SHARE, USER_SHARE_ENCRYPTED);

    const onDisk = await readdir(path.join(dataDir, record.id));
    expect(onDisk.toSorted()).toEqual(['server-share.enc', 'user-share.enc', 'wallet.json']);

    const encrypted = await readFile(path.join(dataDir, record.id, 'server-share.enc'));
    expect(encrypted.includes(SERVER_SHARE)).toBe(false);
  });

  it('creates the wallet directory with mode 0o700 and files with mode 0o600', async () => {
    const record = makeRecord();
    await store.save(record, SERVER_SHARE, USER_SHARE_ENCRYPTED);

    const walletDir = path.join(dataDir, record.id);
    expect((await stat(walletDir)).mode & FILE_MODE_MASK).toBe(0o700);
    const names = ['wallet.json', 'server-share.enc', 'user-share.enc'];
    const modes = await Promise.all(names.map((name) => stat(path.join(walletDir, name))));
    for (const fileStat of modes) {
      expect(fileStat.mode & FILE_MODE_MASK).toBe(0o600);
    }
  });

  it('refuses to save a second wallet under the same id', async () => {
    const record = makeRecord();
    await store.save(record, SERVER_SHARE, USER_SHARE_ENCRYPTED);

    await expect(store.save(record, SERVER_SHARE, USER_SHARE_ENCRYPTED)).rejects.toThrow(
      /already exists/,
    );
  });

  it.each(['../../etc', 'not-a-uuid', '', '..%2F..', randomUUID().toUpperCase()])(
    'refuses to save a record whose id %j is not a lowercase UUID v4',
    async (id) => {
      await expect(store.save(makeRecord(id), SERVER_SHARE, USER_SHARE_ENCRYPTED)).rejects.toThrow(
        /UUID v4/,
      );
    },
  );

  it('returns null from get for a malformed id', async () => {
    await store.save(makeRecord(), SERVER_SHARE, USER_SHARE_ENCRYPTED);

    expect(await store.get('../../etc')).toBeNull();
    expect(await store.get('not-a-uuid')).toBeNull();
    expect(await store.get('..%2F..')).toBeNull();
  });

  it('returns null from get for a valid UUID that was never saved', async () => {
    expect(await store.get(randomUUID())).toBeNull();
  });

  it('throws WalletNotFoundError from loadServerShare for a malformed id', async () => {
    await expect(store.loadServerShare('..%2F..')).rejects.toBeInstanceOf(WalletNotFoundError);
    await expect(store.loadServerShare('../../etc')).rejects.toBeInstanceOf(WalletNotFoundError);
  });

  it('throws WalletNotFoundError from loadServerShare for an unknown UUID', async () => {
    await expect(store.loadServerShare(randomUUID())).rejects.toBeInstanceOf(WalletNotFoundError);
  });

  it('creates nothing outside the data directory when given traversal ids', async () => {
    await store.save(makeRecord(), SERVER_SHARE, USER_SHARE_ENCRYPTED);

    await store.get('../../etc');
    await store.get('..%2F..');
    await expect(store.loadServerShare('../escape')).rejects.toBeInstanceOf(WalletNotFoundError);

    expect(await readdir(tmpRoot)).toEqual(['data']);
  });

  it('throws when loadServerShare is called with a different master key', async () => {
    const record = makeRecord();
    await store.save(record, SERVER_SHARE, USER_SHARE_ENCRYPTED);

    const otherStore = new WalletStore(dataDir, randomBytes(32));

    await expect(otherStore.loadServerShare(record.id)).rejects.toThrow(/decryption failed/);
  });

  describe('listByOwner', () => {
    const OWNER = getAddress('0x00000000000000000000000000000000000000aa');
    const OTHER_OWNER = getAddress('0x00000000000000000000000000000000000000bb');

    it("returns only that owner's records, sorted by createdAt ascending", async () => {
      const newer = recordFor(OWNER, '2026-12-05T12:00:00.000Z');
      const older = recordFor(OWNER, '2026-12-05T09:00:00.000Z');
      const someoneElses = recordFor(OTHER_OWNER, '2026-12-05T10:00:00.000Z');
      await store.save(newer, SERVER_SHARE, USER_SHARE_ENCRYPTED);
      await store.save(someoneElses, SERVER_SHARE, USER_SHARE_ENCRYPTED);
      await store.save(older, SERVER_SHARE, USER_SHARE_ENCRYPTED);

      expect(await store.listByOwner(OWNER)).toEqual([older, newer]);
    });

    it('matches the owner case-insensitively', async () => {
      const record = recordFor(OWNER, '2026-12-05T09:00:00.000Z');
      await store.save(record, SERVER_SHARE, USER_SHARE_ENCRYPTED);

      const lowerCase = OWNER.toLowerCase() as Address;
      const upperCase = `0x${OWNER.slice(2).toUpperCase()}` as Address;
      expect(await store.listByOwner(lowerCase)).toEqual([record]);
      expect(await store.listByOwner(upperCase)).toEqual([record]);
    });

    it('returns an empty list for an owner with no wallets', async () => {
      const otherRecord = recordFor(OTHER_OWNER, '2026-12-05T09:00:00.000Z');
      await store.save(otherRecord, SERVER_SHARE, USER_SHARE_ENCRYPTED);

      expect(await store.listByOwner(OWNER)).toEqual([]);
    });

    it('ignores data-dir entries whose names are not wallet ids', async () => {
      const record = recordFor(OWNER, '2026-12-05T09:00:00.000Z');
      await store.save(record, SERVER_SHARE, USER_SHARE_ENCRYPTED);
      await mkdir(path.join(dataDir, 'not-a-uuid'));
      await writeFile(path.join(dataDir, 'notes.txt'), 'stray file');
      await mkdir(path.join(dataDir, randomUUID()));

      expect(await store.listByOwner(OWNER)).toEqual([record]);
    });

    it('returns an empty list when the data directory does not exist', async () => {
      expect(await store.listByOwner(OWNER)).toEqual([]);
    });
  });
});
