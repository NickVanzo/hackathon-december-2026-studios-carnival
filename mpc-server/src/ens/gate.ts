import { createHash } from 'node:crypto';

import { createPublicClient, http, isAddress, isAddressEqual } from 'viem';
import type { Address, TransactionSerializable } from 'viem';
import { sepolia } from 'viem/chains';

import type { EnsConfig } from '#src/config.ts';
import { ENS_TEXT_KEYS } from '#src/ens/names.ts';

/** What the co-signer reads from an agent's ENS name before it signs. */
export type AgentRecords = {
  /** The name's ETH address record, or null when it has none. */
  address: Address | null;
  /** `guardrail.vault`, or null when unset. */
  vault: string | null;
  /** `guardrail.paused`, or null when unset. */
  paused: string | null;
  /** `mpc.share.server`, or null when unset. */
  serverShare: string | null;
};

/** Reads an agent's records on Sepolia. Replaced by a fake in tests. */
export interface AgentRecordReader {
  read(name: string): Promise<AgentRecords>;
}

export type EnsGateDenial =
  | 'ens_unreadable'
  | 'ens_name_mismatch'
  | 'ens_paused'
  | 'ens_vault_mismatch'
  | 'ens_share_mismatch';

export type EnsGateDecision = { allowed: true } | { allowed: false; code: EnsGateDenial };

export type EnsGateInput = {
  /** The wallet's published ENS name. */
  name: string;
  /** The wallet's address. */
  wallet: Address;
  /** The transaction the agent asks to sign. */
  transaction: TransactionSerializable;
  /** The decrypted server share, to compare with the fingerprint the name commits to. */
  serverShare: Uint8Array;
};

/**
 * Decides, from the agent's live ENS records, whether the co-signer may take part in a signature.
 * A wallet with a name signs only while the name still resolves to it, is not paused, and the
 * transaction goes to the vault the name declares.
 */
export interface EnsGate {
  check(input: EnsGateInput): Promise<EnsGateDecision>;
}

/** How long a name's records are reused. Short, so a pause takes effect within seconds. */
export const ENS_GATE_TTL_MS = 10_000;

/**
 * The fingerprint of a key share, as published in `mpc.share.*` records.
 *
 * @param share - The serialised key share.
 * @returns `sha256:` followed by the hex digest. It reveals nothing usable about the share.
 */
export function shareFingerprint(share: Uint8Array): string {
  return `sha256:${createHash('sha256').update(share).digest('hex')}`;
}

/**
 * Creates the gate. Fails closed: when the records cannot be read, nothing is signed.
 *
 * @param reader - ENS access on Sepolia.
 * @param now - Clock, in milliseconds.
 * @param ttlMs - How long a read is reused.
 */
export function createEnsGate(
  reader: AgentRecordReader,
  now: () => number = Date.now,
  ttlMs: number = ENS_GATE_TTL_MS,
): EnsGate {
  const cache = new Map<string, { at: number; records: AgentRecords }>();
  async function load(name: string): Promise<AgentRecords | null> {
    const hit = cache.get(name);
    if (hit !== undefined && now() - hit.at < ttlMs) {
      return hit.records;
    }
    try {
      const records = await reader.read(name);
      cache.set(name, { at: now(), records });
      return records;
    } catch {
      cache.delete(name);
      return null;
    }
  }
  return {
    async check(input) {
      const records = await load(input.name);
      if (records === null) {
        return { allowed: false, code: 'ens_unreadable' };
      }
      if (records.address === null || !isAddressEqual(records.address, input.wallet)) {
        return { allowed: false, code: 'ens_name_mismatch' };
      }
      if (records.paused?.trim().toLowerCase() === 'true') {
        return { allowed: false, code: 'ens_paused' };
      }
      const to = input.transaction.to;
      if (
        records.vault === null ||
        !isAddress(records.vault) ||
        typeof to !== 'string' ||
        !isAddressEqual(records.vault, to)
      ) {
        return { allowed: false, code: 'ens_vault_mismatch' };
      }
      if (
        records.serverShare !== null &&
        records.serverShare !== shareFingerprint(input.serverShare)
      ) {
        return { allowed: false, code: 'ens_share_mismatch' };
      }
      return { allowed: true };
    },
  };
}

/**
 * Agent records on Sepolia through viem.
 *
 * @param config - Validated ENS settings; only the RPC URL is used.
 */
export function createViemRecordReader(config: Pick<EnsConfig, 'rpcUrl'>): AgentRecordReader {
  const client = createPublicClient({ chain: sepolia, transport: http(config.rpcUrl) });
  return {
    async read(name) {
      const [address, vault, paused, serverShare] = await Promise.all([
        client.getEnsAddress({ name }),
        client.getEnsText({ name, key: ENS_TEXT_KEYS.vault }),
        client.getEnsText({ name, key: ENS_TEXT_KEYS.paused }),
        client.getEnsText({ name, key: ENS_TEXT_KEYS.shareServer }),
      ]);
      return {
        address,
        vault: vault || null,
        paused: paused || null,
        serverShare: serverShare || null,
      };
    },
  };
}
