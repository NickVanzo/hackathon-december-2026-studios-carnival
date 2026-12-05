import { mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

import type { Address, Hex } from 'viem';

import { decryptAtRest, encryptAtRest } from '#src/crypto/at-rest.ts';

export type WalletRecord = {
  id: string;
  ownerAddress: Address;
  address: Address;
  publicKey: Hex;
  apiKeyHash: string;
  createdAt: string;
  /** The agent's ENS name, once its records have been published. */
  ensName?: string;
  /**
   * Fingerprints of the key shares, taken at creation, the only time the signer holds all three.
   * Absent on wallets created before fingerprints existed.
   */
  shareFingerprints?: ShareFingerprints;
};

export type ShareFingerprints = { server: string; agent: string; owner: string };

/** Thrown when no wallet exists for the requested id. */
export class WalletNotFoundError extends Error {
  constructor() {
    super('wallet not found');
    this.name = 'WalletNotFoundError';
  }
}

const UUID_V4_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const DIR_MODE = 0o700;
const FILE_MODE = 0o600;
const WALLET_FILE = 'wallet.json';
const SERVER_SHARE_FILE = 'server-share.enc';
const USER_SHARE_FILE = 'user-share.enc';

/**
 * File-based store for wallet records and their encrypted key shares.
 *
 * Each wallet lives in `<dataDir>/<id>/` and holds `wallet.json`, `server-share.enc` (encrypted
 * under the master key) and `user-share.enc` (already encrypted to the user's public key).
 */
export class WalletStore {
  readonly #dataDir: string;
  readonly #masterKey: Buffer;

  /**
   * @param dataDir - Absolute path of the directory that holds one subdirectory per wallet.
   * @param masterKey - 32-byte key that encrypts the server share at rest.
   */
  constructor(dataDir: string, masterKey: Buffer) {
    this.#dataDir = dataDir;
    this.#masterKey = masterKey;
  }

  /**
   * Persists a new wallet. Fails if a wallet with the same id already exists.
   *
   * @param record - Public wallet metadata; `record.id` must be a lowercase UUID v4.
   * @param serverShare - Raw server key share, encrypted before it touches disk.
   * @param userShareEncrypted - User key share, already encrypted by the caller.
   * @throws {Error} When the id is not a UUID v4, or a wallet with this id already exists.
   */
  async save(
    record: WalletRecord,
    serverShare: Uint8Array,
    userShareEncrypted: Buffer,
  ): Promise<void> {
    assertValidId(record.id);
    await mkdir(this.#dataDir, { recursive: true, mode: DIR_MODE });
    const walletDir = path.join(this.#dataDir, record.id);
    await createWalletDir(walletDir, record.id);
    const serverShareEncrypted = encryptAtRest(
      this.#masterKey,
      serverShare,
      serverShareAad(record.id),
    );
    await writeFile(path.join(walletDir, SERVER_SHARE_FILE), serverShareEncrypted, {
      mode: FILE_MODE,
    });
    await writeFile(path.join(walletDir, USER_SHARE_FILE), userShareEncrypted, {
      mode: FILE_MODE,
    });
    await writeFile(path.join(walletDir, WALLET_FILE), JSON.stringify(record), {
      mode: FILE_MODE,
    });
  }

  /**
   * Reads a wallet record.
   *
   * @param id - Wallet id.
   * @returns The stored record, or `null` when the id is not a UUID v4 or no wallet exists.
   */
  async get(id: string): Promise<WalletRecord | null> {
    if (!isValidId(id)) {
      return null;
    }
    const raw = await readFileOrNull(path.join(this.#walletDir(id), WALLET_FILE));
    if (raw === null) {
      return null;
    }
    return JSON.parse(raw.toString('utf8')) as WalletRecord;
  }

  /**
   * Records the ENS name published for a wallet. Replaces `wallet.json` atomically.
   *
   * @param id - Wallet id.
   * @param ensName - The normalised ENS name.
   * @returns The updated record.
   * @throws {WalletNotFoundError} When the id is not a UUID v4 or no wallet exists for it.
   */
  async setEnsName(id: string, ensName: string): Promise<WalletRecord> {
    const record = await this.get(id);
    if (record === null) {
      throw new WalletNotFoundError();
    }
    const updated: WalletRecord = { ...record, ensName };
    const file = path.join(this.#walletDir(id), WALLET_FILE);
    const temporary = `${file}.tmp`;
    await writeFile(temporary, JSON.stringify(updated), { mode: FILE_MODE });
    await rename(temporary, file);
    return updated;
  }

  /**
   * Decrypts the server share of a wallet.
   *
   * @param id - Wallet id.
   * @returns The raw server key share.
   * @throws {WalletNotFoundError} When the id is not a UUID v4 or no server share exists for it.
   * @throws {Error} When the master key does not match the one the share was encrypted with.
   */
  async loadServerShare(id: string): Promise<Uint8Array> {
    if (!isValidId(id)) {
      throw new WalletNotFoundError();
    }
    const blob = await readFileOrNull(path.join(this.#walletDir(id), SERVER_SHARE_FILE));
    if (blob === null) {
      throw new WalletNotFoundError();
    }
    return decryptAtRest(this.#masterKey, blob, serverShareAad(id));
  }

  /**
   * Lists the wallets created by an owner, oldest first.
   *
   * Data-dir entries whose names are not wallet ids are skipped.
   *
   * @param ownerAddress - Owner address; compared case-insensitively.
   * @returns The owner's records sorted by `createdAt` ascending. Empty when the data directory
   *   does not exist or the owner has no wallets.
   */
  async listByOwner(ownerAddress: Address): Promise<WalletRecord[]> {
    const wanted = ownerAddress.toLowerCase();
    const records = await Promise.all((await this.#walletIds()).map((id) => this.get(id)));
    return records
      .filter(
        (record): record is WalletRecord =>
          record !== null && record.ownerAddress.toLowerCase() === wanted,
      )
      .toSorted((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  #walletDir(id: string): string {
    return path.join(this.#dataDir, id);
  }

  async #walletIds(): Promise<string[]> {
    try {
      const entries = await readdir(this.#dataDir);
      return entries.filter(isValidId);
    } catch (error) {
      if (isErrnoCode(error, 'ENOENT')) {
        return [];
      }
      throw error;
    }
  }
}

function isValidId(id: string): boolean {
  return UUID_V4_PATTERN.test(id);
}

function assertValidId(id: string): void {
  if (!isValidId(id)) {
    throw new Error(`wallet id must be a lowercase UUID v4, got ${JSON.stringify(id)}`);
  }
}

function serverShareAad(id: string): string {
  return `${id}:server-share`;
}

async function createWalletDir(walletDir: string, id: string): Promise<void> {
  try {
    await mkdir(walletDir, { mode: DIR_MODE });
  } catch (error) {
    if (isErrnoCode(error, 'EEXIST')) {
      throw new Error(`wallet ${id} already exists`, { cause: error });
    }
    throw error;
  }
}

async function readFileOrNull(filePath: string): Promise<Buffer | null> {
  try {
    return await readFile(filePath);
  } catch (error) {
    if (isErrnoCode(error, 'ENOENT')) {
      return null;
    }
    throw error;
  }
}

function isErrnoCode(error: unknown, code: string): boolean {
  return error instanceof Error && 'code' in error && error.code === code;
}
