import { encodeFunctionData, parseAbi, toHex } from 'viem';
import type { Address, Hex } from 'viem';
import { normalize, packetToBytes } from 'viem/ens';

/**
 * Names and records of an agent on ENS.
 *
 * An agent's name is `<code>.mcp.<label>.<parent>`: `<label>` is chosen by the owner, and `<code>`
 * comes from the wallet id. The text record keys must match what the guardrail MCP reads
 * (`test/guardrail-mcp/src/ens.ts`).
 */
export const ENS_TEXT_KEYS = {
  extensions: 'guardrail.extensions',
  amberSizePct: 'guardrail.amber-size-pct',
  vault: 'guardrail.vault',
  signer: 'guardrail.signer',
  /** JSON object of the soft-guardrail thresholds, keyed as in `THRESHOLD_KEYS`. */
  thresholds: 'guardrail.thresholds',
  /** `true` while the owner has paused the agent; the co-signer then refuses to sign. */
  paused: 'guardrail.paused',
  /** The wallet's 33-byte compressed group public key; its address is the name's address record. */
  mpcPubkey: 'mpc.pubkey',
  /** How the wallet's key is split. */
  mpcScheme: 'mpc.scheme',
  /** Fingerprints of the three key shares (`sha256:<hex>`), committing to them without revealing them. */
  shareServer: 'mpc.share.server',
  shareAgent: 'mpc.share.agent',
  shareOwner: 'mpc.share.owner',
  /** ENSIP-26: a plain-text description of the agent for other agents and people. */
  agentContext: 'agent-context',
} as const;

/** The `guardrail.extensions` values the MCP understands. */
export const EXTENSION_VALUES = ['news', 'trading', 'news,trading', 'none'] as const;
export type ExtensionsValue = (typeof EXTENSION_VALUES)[number];

/** The soft-guardrail thresholds the MCP understands in `guardrail.thresholds`. */
export const THRESHOLD_KEYS = [
  'newsWindowHours',
  'marketSevereForAmber',
  'volAmberPct',
  'volRedPct',
  'impactAmberPct',
  'impactRedPct',
] as const;
export type Thresholds = Partial<Record<(typeof THRESHOLD_KEYS)[number], number>>;

/** The `guardrail.thresholds` value: compact JSON with the keys in `THRESHOLD_KEYS` order. */
export function thresholdsRecord(thresholds: Thresholds): string {
  const ordered: Record<string, number> = {};
  for (const key of THRESHOLD_KEYS) {
    const value = thresholds[key];
    if (value !== undefined) {
      ordered[key] = value;
    }
  }
  return JSON.stringify(ordered);
}

/** The MCP package that installs the agent's guardrail server. */
export const MCP_PACKAGE = 'hedera-guardrail-mcp';

/** The `mpc.scheme` record. The signer deals the shares, so it says so. */
export const MPC_SCHEME =
  'dkls23; threshold 2 of 3; parties: server, agent, owner; shares dealt by the signer';

/** Coin type of the ETH address record (SLIP-44). */
const ETH_COIN_TYPE = 60n;
const LABEL_PATTERN = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;
const MIN_LABEL_LENGTH = 3;
const MAX_LABEL_LENGTH = 32;
const AGENT_CODE_LENGTH = 8;

export const resolverAbi = parseAbi([
  'function setText(bytes name, string key, string value)',
  'function setAddress(bytes name, uint256 coinType, bytes value)',
  'function multicall(bytes[] data) returns (bytes[])',
]);

/**
 * Normalises and checks an owner's label.
 *
 * @param raw - The label as typed.
 * @returns The normalised label, or null when it is not one label of 3 to 32 characters made of
 *   lowercase letters, digits and inner hyphens after ENS normalisation.
 */
export function parseLabel(raw: string): string | null {
  let label: string;
  try {
    label = normalize(raw.trim());
  } catch {
    return null;
  }
  if (label.length < MIN_LABEL_LENGTH || label.length > MAX_LABEL_LENGTH) {
    return null;
  }
  return LABEL_PATTERN.test(label) ? label : null;
}

/**
 * The short code that names one agent under its owner's label.
 *
 * @param walletId - The wallet's UUID.
 * @returns The first 8 hex digits of the wallet id.
 */
export function agentCode(walletId: string): string {
  return walletId.replaceAll('-', '').slice(0, AGENT_CODE_LENGTH).toLowerCase();
}

/** `<label>.<parent>`: the owner's name, whose address record says who owns the label. */
export function labelName(label: string, parent: string): string {
  return `${label}.${parent}`;
}

/** `<code>.mcp.<label>.<parent>`: the agent's name. */
export function agentName(walletId: string, label: string, parent: string): string {
  return `${agentCode(walletId)}.mcp.${labelName(label, parent)}`;
}

export type AgentContextInput = {
  name: string;
  wallet: Address;
  vault: Address;
  extensions: ExtensionsValue;
  amberSizePct: number;
};

/**
 * The ENSIP-26 `agent-context` text: what the agent is and how to install it.
 *
 * @param input - The agent's name, address, vault and soft-guardrail settings.
 * @returns Plain text, a few sentences long.
 */
export function agentContext(input: AgentContextInput): string {
  const soft =
    input.extensions === 'none'
      ? 'Soft guardrails are off.'
      : `Soft guardrails: ${input.extensions} extensions; at AMBER it may use ${String(input.amberSizePct)}% of the hard limits.`;
  return [
    `${input.name} is an AI trading agent (address ${input.wallet}).`,
    `It swaps HBAR and USDC on Hedera testnet (chain 296) only through the guarded vault ${input.vault}, whose owner sets hard limits the agent cannot exceed and can pause it or withdraw at any time.`,
    soft,
    `It signs with a 2-of-3 MPC wallet whose co-signer signs only while this name resolves to the agent, is not paused, and the transaction goes to that vault. Install its guardrail MCP in Claude Code with: claude mcp add guardrail -e AGENT_NAME=${input.name} -e AGENT_SHARES=<path to the agent shares file> -- npx -y ${MCP_PACKAGE}`,
  ].join(' ');
}

export type RecordWrite = {
  /** The agent's name and the address it must resolve to. */
  agent: { name: string; address: Address };
  /** Text records of the agent's name. */
  texts: Readonly<Record<string, string>>;
  /** When set, also claims `name` for `owner` by writing its address record. */
  label?: { name: string; owner: Address };
};

/**
 * Encodes the resolver calls of one update, for a single `multicall`.
 *
 * @param write - The names, addresses and text records to set.
 * @returns ABI-encoded `setAddress` and `setText` calls, addressed by DNS-encoded name.
 */
export function encodeRecordCalls(write: RecordWrite): Hex[] {
  const agent = dnsEncode(write.agent.name);
  const calls: Hex[] = [];
  if (write.label !== undefined) {
    calls.push(setAddressCall(dnsEncode(write.label.name), write.label.owner));
  }
  calls.push(setAddressCall(agent, write.agent.address));
  for (const [key, value] of Object.entries(write.texts)) {
    calls.push(
      encodeFunctionData({ abi: resolverAbi, functionName: 'setText', args: [agent, key, value] }),
    );
  }
  return calls;
}

function setAddressCall(name: Hex, address: Address): Hex {
  return encodeFunctionData({
    abi: resolverAbi,
    functionName: 'setAddress',
    args: [name, ETH_COIN_TYPE, address],
  });
}

function dnsEncode(name: string): Hex {
  return toHex(packetToBytes(normalize(name)));
}
