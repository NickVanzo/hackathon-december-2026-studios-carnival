/**
 * AGENT_NAME=<code>.mcp.<user>.carnival.eth makes the agent's ENS name the source of its configuration.
 * It can be the only setting: the shares file is found in ~/.guardrail or ~/Downloads when AGENT_SHARES is unset.
 *
 * The name's records (on Sepolia, ENSv2) say which extensions run, how strict AMBER is, and which vault
 * and signer the agent uses. They replace EXTENSIONS, AMBER_SIZE_PCT, VAULT and SIGNER_URL, so the owner
 * can change the agent's behaviour by editing a record instead of reinstalling the MCP.
 *
 * The name must be bound to this agent: its address record has to be the agent's own MPC address, and the
 * vault it names has to list that address as its agent. Anything else refuses to start (fail closed).
 *
 * This module must not import ./config.ts: it runs first and writes the environment config.ts reads.
 */
import { createHash, ECDH } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

import { createPublicClient, http, isAddress, isAddressEqual, parseAbi, type Address, type Hex } from 'viem';
import { publicKeyToAddress } from 'viem/accounts';
import { sepolia } from 'viem/chains';
import { normalize } from 'viem/ens';

/** Text record keys. Every one is optional except that a name with a vault must pass the binding check. */
export const ENS_KEYS = {
  extensions: 'guardrail.extensions',
  amberSizePct: 'guardrail.amber-size-pct',
  vault: 'guardrail.vault',
  signer: 'guardrail.signer',
  /** JSON object of soft-guardrail thresholds; a missing key means the default. */
  thresholds: 'guardrail.thresholds',
  /** `true` while the owner has paused the agent. The co-signer refuses to sign while it is set. */
  paused: 'guardrail.paused',
  /** The MPC wallet's compressed group public key. Its address must be the name's address. */
  mpcPubkey: 'mpc.pubkey',
  /** `sha256:<hex>` of the agent's key share, committed at wallet creation. */
  shareAgent: 'mpc.share.agent',
} as const;

export type EnsAgentConfig = {
  name: string;
  address: Address;
  extensions?: string;
  amberSizePct?: string;
  vault?: Address;
  signer?: string;
  /** Environment variables for the thresholds the name sets, e.g. `{ VOL_RED_PCT: '12' }`. */
  thresholds: Record<string, string>;
  paused: boolean;
  mpcPubkey?: string;
  shareAgent?: string;
};

const vaultAbi = parseAbi(['function agent() view returns (address)']);

/** Reads the agent's records. Throws when the name does not resolve to an address. */
export async function resolveAgentName(rawName: string, env: NodeJS.ProcessEnv = process.env): Promise<EnsAgentConfig> {
  const name = normalize(rawName);
  const ens = createPublicClient({ chain: sepolia, transport: http(env.ENS_RPC ?? 'https://ethereum-sepolia-rpc.publicnode.com') });
  const [address, extensions, amberSizePct, vault, signer, paused, mpcPubkey, shareAgent, thresholds] = await Promise.all([
    ens.getEnsAddress({ name }),
    ens.getEnsText({ name, key: ENS_KEYS.extensions }),
    ens.getEnsText({ name, key: ENS_KEYS.amberSizePct }),
    ens.getEnsText({ name, key: ENS_KEYS.vault }),
    ens.getEnsText({ name, key: ENS_KEYS.signer }),
    ens.getEnsText({ name, key: ENS_KEYS.paused }),
    ens.getEnsText({ name, key: ENS_KEYS.mpcPubkey }),
    ens.getEnsText({ name, key: ENS_KEYS.shareAgent }),
    ens.getEnsText({ name, key: ENS_KEYS.thresholds }),
  ]);
  if (!address) throw new Error(`${name} does not resolve to an address on Sepolia`);
  if (vault && !isAddress(vault)) throw new Error(`${name}: ${ENS_KEYS.vault} is not an address`);
  if (signer && !/^https:\/\//.test(signer)) throw new Error(`${name}: ${ENS_KEYS.signer} must be an https URL`);
  if (amberSizePct) {
    const pct = Number(amberSizePct);
    if (!Number.isFinite(pct) || pct < 0 || pct > 100) throw new Error(`${name}: ${ENS_KEYS.amberSizePct} must be between 0 and 100`);
  }
  return {
    name,
    address,
    extensions: extensions || undefined,
    amberSizePct: amberSizePct || undefined,
    vault: (vault || undefined) as Address | undefined,
    signer: signer || undefined,
    thresholds: parseThresholds(name, thresholds),
    paused: paused?.trim().toLowerCase() === 'true',
    mpcPubkey: mpcPubkey || undefined,
    shareAgent: shareAgent || undefined,
  };
}

/** Threshold keys of `guardrail.thresholds` and the environment variable each one sets. */
const THRESHOLD_ENV: Record<string, string> = {
  newsWindowHours: 'NEWS_WINDOW_HOURS',
  marketSevereForAmber: 'MARKET_SEVERE_FOR_AMBER',
  volAmberPct: 'VOL_AMBER_PCT',
  volRedPct: 'VOL_RED_PCT',
  impactAmberPct: 'IMPACT_AMBER_PCT',
  impactRedPct: 'IMPACT_RED_PCT',
};

/** Reads the thresholds record. Unknown keys are ignored; a malformed record or value refuses to start. */
export function parseThresholds(name: string, raw: string | null): Record<string, string> {
  if (!raw) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(`${name}: ${ENS_KEYS.thresholds} is not JSON`);
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error(`${name}: ${ENS_KEYS.thresholds} must be a JSON object`);
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(parsed)) {
    const variable = THRESHOLD_ENV[key];
    if (variable === undefined) continue;
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) throw new Error(`${name}: ${ENS_KEYS.thresholds}.${key} must be a number, 0 or more`);
    env[variable] = String(value);
  }
  return env;
}

/** The Ethereum address of a 33-byte compressed secp256k1 public key. Throws when it is not one. */
export function addressOfCompressedKey(compressed: string): Address {
  if (!/^0x0[23][0-9a-fA-F]{64}$/.test(compressed)) throw new Error('not a compressed secp256k1 public key');
  const uncompressed = ECDH.convertKey(Buffer.from(compressed.slice(2), 'hex'), 'secp256k1', undefined, undefined, 'uncompressed') as Buffer;
  return publicKeyToAddress(`0x${uncompressed.toString('hex')}` as Hex);
}

/** The fingerprint the signer publishes for a key share: `sha256:<hex>` of its bytes. */
export function shareFingerprint(share: Uint8Array): string {
  return `sha256:${createHash('sha256').update(share).digest('hex')}`;
}

/** Where the shares file is looked for when AGENT_SHARES is not set: the MCP's own folder, then the browser's. */
export function defaultSharesDirs(home: string = homedir()): string[] {
  return [join(home, '.guardrail'), join(home, 'Downloads')];
}

/**
 * Finds the agent's shares file without being told its path. The dashboard saves it as
 * `agent-shares-<wallet id>.json`, and the name's first label is the first 8 hex digits of that id.
 * Only a file whose address is the name's address is accepted, so another agent's file is never picked;
 * the binding check then verifies the key share itself. Returns null when no such file exists.
 */
export async function findSharesFile(name: string, address: Address, dirs: string[] = defaultSharesDirs()): Promise<string | null> {
  const code = name.split('.')[0] ?? '';
  if (!/^[0-9a-f]{8}$/.test(code)) return null;
  for (const dir of dirs) {
    const files = await readdir(dir).catch(() => [] as string[]);
    for (const file of files.filter((f) => f.startsWith(`agent-shares-${code}`) && f.endsWith('.json')).sort()) {
      const path = join(dir, file);
      try {
        const own = JSON.parse(await readFile(path, 'utf8')) as { address?: unknown };
        if (typeof own.address === 'string' && isAddress(own.address) && isAddressEqual(own.address, address)) return path;
      } catch {
        // Unreadable or not JSON: not our file.
      }
    }
  }
  return null;
}

/**
 * Checks the name belongs to this agent: the published MPC public key gives the name's address, the local
 * shares file is for that address and holds the share the name commits to, and the vault lists it as agent.
 */
async function checkBinding(agent: EnsAgentConfig, env: NodeJS.ProcessEnv): Promise<string[]> {
  const notes: string[] = [];
  if (agent.mpcPubkey) {
    let derived: Address;
    try {
      derived = addressOfCompressedKey(agent.mpcPubkey);
    } catch {
      throw new Error(`${agent.name}: ${ENS_KEYS.mpcPubkey} is not a compressed public key`);
    }
    if (!isAddressEqual(derived, agent.address)) {
      throw new Error(`${agent.name}: ${ENS_KEYS.mpcPubkey} gives ${derived}, but the name resolves to ${agent.address}`);
    }
    notes.push('the published MPC public key gives the name\'s address');
  }
  const sharesPath = env.AGENT_SHARES || env.AGENT_CREDENTIALS;
  if (sharesPath) {
    const own = JSON.parse(await readFile(sharesPath, 'utf8')) as { address: Address; keyshare?: string };
    if (!isAddressEqual(own.address, agent.address)) {
      throw new Error(`${agent.name} resolves to ${agent.address}, but this shares file is for ${own.address}`);
    }
    notes.push('name matches the local shares file');
    if (agent.shareAgent) {
      const local = shareFingerprint(Buffer.from(own.keyshare ?? '', 'base64'));
      if (local !== agent.shareAgent) {
        throw new Error(`${agent.name}: the local key share is not the one the name commits to (${ENS_KEYS.shareAgent})`);
      }
      notes.push('the local key share matches the fingerprint on the name');
    }
  } else {
    notes.push(`no shares file: AGENT_SHARES is not set and none for this agent was found in ${defaultSharesDirs().join(' or ')}, so swaps run as dry-run`);
  }
  if (agent.vault) {
    const hedera = createPublicClient({ transport: http(env.HEDERA_RPC ?? 'https://testnet.hashio.io/api') });
    const vaultAgent = await hedera.readContract({ address: agent.vault, abi: vaultAbi, functionName: 'agent' });
    if (!isAddressEqual(vaultAgent, agent.address)) {
      throw new Error(`vault ${agent.vault} has agent ${vaultAgent}, not ${agent.address} (${agent.name})`);
    }
    notes.push('the vault lists this address as its agent');
  }
  return notes;
}

/**
 * When AGENT_NAME is set, resolves it, verifies the binding and writes the records into the environment
 * that config.ts reads. ENS wins over values already in the environment. Returns null when AGENT_NAME is unset.
 */
export async function applyEnsConfig(env: NodeJS.ProcessEnv = process.env): Promise<EnsAgentConfig | null> {
  const rawName = env.AGENT_NAME?.trim();
  if (!rawName) return null;
  const agent = await resolveAgentName(rawName, env);
  let found: string | null = null;
  if (!env.AGENT_SHARES && !env.AGENT_CREDENTIALS) {
    found = await findSharesFile(agent.name, agent.address);
    if (found !== null) env.AGENT_SHARES = found;
  }
  const notes = await checkBinding(agent, env);
  if (found !== null) notes.unshift(`shares file found at ${found}`);

  if (agent.extensions !== undefined) env.EXTENSIONS = agent.extensions;
  if (agent.amberSizePct !== undefined) env.AMBER_SIZE_PCT = agent.amberSizePct;
  if (agent.vault !== undefined) env.VAULT = agent.vault;
  if (agent.signer !== undefined) env.SIGNER_URL = agent.signer;
  Object.assign(env, agent.thresholds);
  env.GUARDRAIL_ENS_PAUSED = agent.paused ? 'true' : 'false';
  if (agent.paused) notes.push('PAUSED by the owner on ENS: the co-signer will refuse to sign until it is unpaused');

  const applied = Object.entries({ extensions: agent.extensions, 'amber %': agent.amberSizePct, vault: agent.vault, signer: agent.signer, ...agent.thresholds })
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => `${k}=${v}`);
  // stderr only: stdout carries the MCP protocol.
  console.error(`ENS ${agent.name} -> ${agent.address}; ${applied.join(', ') || 'no config records'}; ${notes.join('; ')}`);
  return agent;
}
