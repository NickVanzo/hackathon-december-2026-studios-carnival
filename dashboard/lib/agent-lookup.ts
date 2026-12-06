import { getEnsParent, labelFromName } from "@/lib/ens";
import { describeError } from "@/lib/errors";
import { isRecord } from "@/lib/guards";
import { hederaReadProvider, toUnits } from "@/lib/hedera";
import { utf8ToHex } from "@/lib/hex";
import { addressFromCompressedKey, checksumAddress, namehash } from "@/lib/keccak";
import { fromUnits, readVault, readVaultRoles, TOKENS, type TokenLimits, type TokenSymbol, type VaultState } from "@/lib/vault";

/**
 * The public agent page: everything anyone can read about an agent from its ENS name, with no
 * wallet. Records come from Sepolia through the ENS Universal Resolver, the vault from Hedera
 * testnet, and the checks are computed here from those two reads.
 */
declare global {
  namespace NodeJS {
    interface ProcessEnv {
      NEXT_PUBLIC_SEPOLIA_RPC?: string;
    }
  }
}

const DEFAULT_SEPOLIA_RPC = "https://ethereum-sepolia-rpc.publicnode.com";
/** The ENS Universal Resolver on Sepolia (the address viem uses). */
const UNIVERSAL_RESOLVER = "0xeeeeeeee14d718c2b47d9923deab1335e144eeee";
const SELECTOR = {
  resolve: "0x9061b923", // resolve(bytes,bytes)
  addr: "3b3b57de", // addr(bytes32)
  text: "59d1d43c", // text(bytes32,string)
} as const;
const EXECUTION_REVERTED = 3;
const ADDRESS_PATTERN = /^0x[0-9a-fA-F]{40}$/;
const NAME_LABEL_PATTERN = /^[a-z0-9_-]+$/;
const MAX_LABEL_BYTES = 63;

/** The text records of an agent's name, in the order the page shows them. */
export const AGENT_RECORDS = [
  { key: "guardrail.vault", about: "The vault contract on Hedera testnet that holds the funds and enforces the hard limits." },
  { key: "guardrail.signer", about: "The co-signer's URL. The agent cannot sign a transaction without it." },
  { key: "guardrail.paused", about: "The owner's kill switch. The co-signer refuses to sign while this is true." },
  { key: "guardrail.extensions", about: "The soft guardrails the agent runs before each trade (news, trading, both or none)." },
  { key: "guardrail.amber-size-pct", about: "The share of the hard limits the agent may use while a soft guardrail is at AMBER." },
  { key: "guardrail.thresholds", about: "Soft-guardrail thresholds that differ from the defaults, as JSON. Empty braces mean all defaults." },
  { key: "mpc.pubkey", about: "The wallet's group public key (compressed secp256k1). Its address is the name's address; two of the three key shares must take part in every signature." },
  { key: "mpc.scheme", about: "The MPC signing scheme behind the wallet." },
  { key: "mpc.share.server", about: "Fingerprint of the key share held by the co-signer." },
  { key: "mpc.share.agent", about: "Fingerprint of the key share held by the agent." },
  { key: "mpc.share.owner", about: "Fingerprint of the key share held by the owner." },
  { key: "agent-context", about: "A plain-text description of the agent for people and other agents (ENSIP-26)." },
] as const;
export type AgentRecordKey = (typeof AGENT_RECORDS)[number]["key"];

export type CheckStatus = "pass" | "fail" | "unknown";

export interface AgentCheck {
  readonly title: string;
  readonly status: CheckStatus;
  readonly reason: string;
}

export interface AgentReport {
  readonly name: string;
  /** The name's ETH address record, or null when it has none. */
  readonly address: string | null;
  /** Each record's value, or null when it is not published. */
  readonly records: Readonly<Record<AgentRecordKey, string | null>>;
  /** `guardrail.vault` when it is an address. */
  readonly vault: string | null;
  readonly roles: { readonly agent: string; readonly owner: string } | null;
  readonly state: VaultState | null;
  /** Why the vault could not be read on Hedera, if it could not. */
  readonly vaultError: string | null;
  readonly checks: readonly AgentCheck[];
}

export function getSepoliaRpc(): string {
  return process.env.NEXT_PUBLIC_SEPOLIA_RPC ?? DEFAULT_SEPOLIA_RPC;
}

export function agentPagePath(name: string): string {
  return `/agent/${encodeURIComponent(name)}`;
}

export function hashscanAddress(address: string): string {
  return `https://hashscan.io/testnet/address/${address}`;
}

/** Lowercases and checks a typed name. Returns the name to look up, or why it cannot be looked up. */
export function parseAgentName(raw: string): { name: string; error: null } | { name: null; error: string } {
  const name = raw.trim().toLowerCase().replace(/\.$/, "");
  if (name === "") {
    return { name: null, error: "Type an agent name." };
  }
  const labels = name.split(".");
  if (labels.length < 2) {
    return { name: null, error: `Type the full name, such as <agent>.mcp.<label>.${getEnsParent()}.` };
  }
  if (!labels.every((label) => NAME_LABEL_PATTERN.test(label) && label.length <= MAX_LABEL_BYTES)) {
    return { name: null, error: "This page looks up names made of letters, digits and hyphens, separated by dots." };
  }
  return { name, error: null };
}

const word = (hex: string): string => hex.padStart(64, "0");
const uintWord = (value: number): string => word(value.toString(16));
const paddedLength = (hex: string): number => Math.ceil(hex.length / 64) * 64;
/** A `bytes` or `string` value: its length, then its content padded to whole words. */
const bytesValue = (hex: string): string => uintWord(hex.length / 2) + hex.padEnd(paddedLength(hex), "0");

function dnsEncode(name: string): string {
  const labels = name.split(".").map((label) => uintWord(label.length).slice(-2) + utf8ToHex(label).slice(2));
  return `${labels.join("")}00`;
}

/** Calldata asking the Universal Resolver to run `call` on the resolver of `name`. */
function resolveCall(name: string, call: string): string {
  const dnsName = dnsEncode(name);
  return SELECTOR.resolve + uintWord(64) + uintWord(64 + 32 + paddedLength(dnsName) / 2) + bytesValue(dnsName) + bytesValue(call);
}

const addrCall = (name: string): string => resolveCall(name, SELECTOR.addr + namehash(name));
const textCall = (name: string, key: string): string =>
  resolveCall(name, SELECTOR.text + namehash(name) + uintWord(64) + bytesValue(utf8ToHex(key).slice(2)));

/** The `bytes` value whose offset is the first word of `hex` (no 0x), or "" when there is none. */
function bytesAt(hex: string): string {
  const offset = Number.parseInt(hex.slice(0, 64) || "0", 16) * 2;
  const length = Number.parseInt(hex.slice(offset, offset + 64) || "0", 16) * 2;
  return hex.slice(offset + 64, offset + 64 + length);
}

/** The resolver's answer inside a Universal Resolver result, or "" for a revert or no answer. */
const resolverAnswer = (result: string | null): string => (result === null ? "" : bytesAt(result.replace(/^0x/, "")));

function decodeAddress(result: string | null): string | null {
  const answer = resolverAnswer(result);
  const digits = answer.slice(24, 64);
  return digits.length === 40 && !/^0+$/.test(digits) ? checksumAddress(digits) : null;
}

function decodeText(result: string | null): string | null {
  const text = bytesAt(resolverAnswer(result));
  if (text === "") {
    return null;
  }
  const bytes = Uint8Array.from(text.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16));
  return new TextDecoder().decode(bytes).trim() || null;
}

/**
 * Runs `eth_call`s on Sepolia in one batch request.
 *
 * @returns One entry per call: the returned data, or null when that call reverted (the Universal
 *   Resolver reverts for a name that has no resolver).
 * @throws Error when the RPC is unreachable or answers with anything other than a result or a revert.
 */
async function sepoliaCalls(calls: readonly string[]): Promise<(string | null)[]> {
  const body = calls.map((data, id) => ({
    jsonrpc: "2.0",
    id,
    method: "eth_call",
    params: [{ to: UNIVERSAL_RESOLVER, data }, "latest"],
  }));
  let response: Response;
  try {
    response = await fetch(getSepoliaRpc(), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch (err) {
    throw new Error(`The Sepolia RPC is not reachable (${describeError(err)}).`);
  }
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok || !Array.isArray(payload)) {
    const detail = isRecord(payload) && isRecord(payload["error"]) ? `: ${String(payload["error"]["message"])}` : "";
    throw new Error(`The Sepolia RPC refused the request (HTTP ${response.status})${detail}.`);
  }
  const answers = new Map<number, unknown>();
  for (const entry of payload as unknown[]) {
    if (isRecord(entry) && typeof entry["id"] === "number") answers.set(entry["id"], entry);
  }
  return calls.map((_, id) => {
    const entry = answers.get(id);
    if (!isRecord(entry)) {
      throw new Error("The Sepolia RPC left a read unanswered.");
    }
    if (typeof entry["result"] === "string") {
      return entry["result"];
    }
    const error = entry["error"];
    const message = isRecord(error) ? String(error["message"]) : "no result";
    if (isRecord(error) && (error["code"] === EXECUTION_REVERTED || /revert/i.test(message))) {
      return null;
    }
    throw new Error(`The Sepolia RPC failed to read the name: ${message}.`);
  });
}

const sameAddress = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

/** What is left of today's cap, in the token's own units. Never below zero. */
export function leftToday(symbol: TokenSymbol, limits: TokenLimits): string {
  const { decimals } = TOKENS[symbol];
  const left = toUnits(limits.dailyCap, decimals) - toUnits(limits.spentToday, decimals);
  return fromUnits(left > 0n ? left : 0n, decimals);
}

interface Facts {
  readonly name: string;
  readonly address: string | null;
  readonly publicKey: string | null;
  readonly vault: string | null;
  readonly vaultRecord: string | null;
  readonly roles: { readonly agent: string; readonly owner: string } | null;
  readonly vaultError: string | null;
  readonly label: string | null;
  readonly labelAddress: string | null;
}

function resolvesCheck({ address }: Facts): AgentCheck {
  const title = "Name resolves to the agent wallet";
  return address === null
    ? { title, status: "fail", reason: "The name has no ETH address record." }
    : { title, status: "pass", reason: `Its address record is ${address}.` };
}

/** Why the vault's roles are not known, when they are not. */
function noRoles({ vault, vaultRecord, vaultError }: Facts): { status: CheckStatus; reason: string } {
  if (vault === null) {
    return vaultRecord === null
      ? { status: "unknown", reason: "No vault is published under guardrail.vault." }
      : { status: "fail", reason: "guardrail.vault is not an address." };
  }
  return vaultError === null
    ? { status: "fail", reason: "There is no vault contract at that address on Hedera testnet." }
    : { status: "unknown", reason: `The vault could not be read on Hedera: ${vaultError}` };
}

function vaultAgentCheck(facts: Facts): AgentCheck {
  const title = "Vault lists this address as its agent";
  const { address, roles } = facts;
  if (roles === null) {
    return { title, ...noRoles(facts) };
  }
  if (address === null) {
    return { title, status: "unknown", reason: `The vault's agent is ${roles.agent}, but the name has no address to compare.` };
  }
  return sameAddress(roles.agent, address)
    ? { title, status: "pass", reason: "agent() on the vault returns the same address." }
    : { title, status: "fail", reason: `agent() on the vault returns ${roles.agent}.` };
}

function publicKeyCheck({ address, publicKey }: Facts): AgentCheck {
  const title = "Public key matches the address";
  if (publicKey === null) {
    return { title, status: "unknown", reason: "No public key is published under mpc.pubkey." };
  }
  let derived: string;
  try {
    derived = addressFromCompressedKey(publicKey);
  } catch (err) {
    return { title, status: "fail", reason: `mpc.pubkey is not a valid key: ${describeError(err)}.` };
  }
  if (address === null) {
    return { title, status: "unknown", reason: `The key gives ${derived}, but the name has no address to compare.` };
  }
  return sameAddress(derived, address)
    ? { title, status: "pass", reason: "The address derived from mpc.pubkey is the same address." }
    : { title, status: "fail", reason: `mpc.pubkey gives ${derived}.` };
}

function ownerLabelCheck(facts: Facts): AgentCheck {
  const title = "Owner's label";
  const { label, labelAddress, roles } = facts;
  if (label === null) {
    return { title, status: "unknown", reason: `The name is not of the form <agent>.mcp.<label>.${getEnsParent()}.` };
  }
  const labelName = `${label}.${getEnsParent()}`;
  if (labelAddress === null) {
    return { title, status: "fail", reason: `${labelName} has no ETH address record.` };
  }
  if (roles === null) {
    const why = noRoles(facts);
    return { title, status: "unknown", reason: `${labelName} resolves to ${labelAddress}, but the vault's owner is not known. ${why.reason}` };
  }
  return sameAddress(labelAddress, roles.owner)
    ? { title, status: "pass", reason: `${labelName} resolves to the vault's owner.` }
    : { title, status: "fail", reason: `${labelName} resolves to ${labelAddress}, not to the vault's owner.` };
}

async function readVaultFor(vault: string): Promise<Pick<AgentReport, "roles" | "state" | "vaultError">> {
  try {
    const roles = await readVaultRoles(hederaReadProvider, vault);
    if (roles === null) {
      return { roles: null, state: null, vaultError: null };
    }
    const checksummed = { agent: checksumAddress(roles.agent), owner: checksumAddress(roles.owner) };
    try {
      return { roles: checksummed, state: await readVault(hederaReadProvider, vault, roles.agent), vaultError: null };
    } catch (err) {
      return { roles: checksummed, state: null, vaultError: describeError(err) };
    }
  } catch (err) {
    return { roles: null, state: null, vaultError: describeError(err) };
  }
}

/**
 * Reads an agent's name on Sepolia and its vault on Hedera, and runs the checks.
 *
 * @param name - A name accepted by `parseAgentName`.
 * @throws Error when Sepolia cannot be read. A failed Hedera read is reported in `vaultError` instead.
 */
export async function lookUpAgent(name: string): Promise<AgentReport> {
  const label = labelFromName(name);
  const calls = [addrCall(name), ...AGENT_RECORDS.map(({ key }) => textCall(name, key))];
  if (label !== null) {
    calls.push(addrCall(`${label}.${getEnsParent()}`));
  }
  const results = await sepoliaCalls(calls);
  const address = decodeAddress(results[0] ?? null);
  const records = Object.fromEntries(
    AGENT_RECORDS.map(({ key }, i) => [key, decodeText(results[i + 1] ?? null)]),
  ) as Record<AgentRecordKey, string | null>;
  const labelAddress = label === null ? null : decodeAddress(results[AGENT_RECORDS.length + 1] ?? null);

  const vaultRecord = records["guardrail.vault"];
  const vault = vaultRecord !== null && ADDRESS_PATTERN.test(vaultRecord) ? checksumAddress(vaultRecord) : null;
  const onHedera = vault === null ? { roles: null, state: null, vaultError: null } : await readVaultFor(vault);

  const facts: Facts = {
    name,
    address,
    publicKey: records["mpc.pubkey"],
    vault,
    vaultRecord,
    roles: onHedera.roles,
    vaultError: onHedera.vaultError,
    label,
    labelAddress,
  };
  return {
    name,
    address,
    records,
    vault,
    ...onHedera,
    checks: [resolvesCheck(facts), vaultAgentCheck(facts), publicKeyCheck(facts), ownerLabelCheck(facts)],
  };
}
