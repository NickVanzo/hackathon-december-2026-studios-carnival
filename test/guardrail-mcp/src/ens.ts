/**
 * AGENT_NAME=<code>.mcp.<user>.carnival.eth makes the agent's ENS name the source of its configuration.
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
import { readFile } from 'node:fs/promises';

import { createPublicClient, http, isAddress, isAddressEqual, parseAbi, type Address } from 'viem';
import { sepolia } from 'viem/chains';
import { normalize } from 'viem/ens';

/** Text record keys. Every one is optional except that a name with a vault must pass the binding check. */
export const ENS_KEYS = {
  extensions: 'guardrail.extensions',
  amberSizePct: 'guardrail.amber-size-pct',
  vault: 'guardrail.vault',
  signer: 'guardrail.signer',
} as const;

export type EnsAgentConfig = {
  name: string;
  address: Address;
  extensions?: string;
  amberSizePct?: string;
  vault?: Address;
  signer?: string;
};

const vaultAbi = parseAbi(['function agent() view returns (address)']);

/** Reads the agent's records. Throws when the name does not resolve to an address. */
export async function resolveAgentName(rawName: string, env: NodeJS.ProcessEnv = process.env): Promise<EnsAgentConfig> {
  const name = normalize(rawName);
  const ens = createPublicClient({ chain: sepolia, transport: http(env.ENS_RPC ?? 'https://ethereum-sepolia-rpc.publicnode.com') });
  const [address, extensions, amberSizePct, vault, signer] = await Promise.all([
    ens.getEnsAddress({ name }),
    ens.getEnsText({ name, key: ENS_KEYS.extensions }),
    ens.getEnsText({ name, key: ENS_KEYS.amberSizePct }),
    ens.getEnsText({ name, key: ENS_KEYS.vault }),
    ens.getEnsText({ name, key: ENS_KEYS.signer }),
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
  };
}

/** Checks the name belongs to this agent: same address as the local credentials, and the vault's agent. */
async function checkBinding(agent: EnsAgentConfig, env: NodeJS.ProcessEnv): Promise<string[]> {
  const notes: string[] = [];
  if (env.AGENT_CREDENTIALS) {
    const own = (JSON.parse(await readFile(env.AGENT_CREDENTIALS, 'utf8')) as { address: Address }).address;
    if (!isAddressEqual(own, agent.address)) {
      throw new Error(`${agent.name} resolves to ${agent.address}, but these credentials are for ${own}`);
    }
    notes.push('name matches the local credentials');
  } else {
    notes.push('no AGENT_CREDENTIALS, so the name was not checked against a local wallet');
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
  const notes = await checkBinding(agent, env);

  if (agent.extensions !== undefined) env.EXTENSIONS = agent.extensions;
  if (agent.amberSizePct !== undefined) env.AMBER_SIZE_PCT = agent.amberSizePct;
  if (agent.vault !== undefined) env.VAULT = agent.vault;
  if (agent.signer !== undefined) env.SIGNER_URL = agent.signer;

  const applied = Object.entries({ extensions: agent.extensions, 'amber %': agent.amberSizePct, vault: agent.vault, signer: agent.signer })
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => `${k}=${v}`);
  // stderr only: stdout carries the MCP protocol.
  console.error(`ENS ${agent.name} -> ${agent.address}; ${applied.join(', ') || 'no config records'}; ${notes.join('; ')}`);
  return agent;
}
