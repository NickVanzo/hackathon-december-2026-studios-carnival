import { useEffect, useState } from "react";

import { describeError } from "@/lib/errors";
import { ensureAuthorized, personalSign, type EthereumProvider } from "@/lib/ethereum";
import { thresholdsFor, type McpOptions } from "@/lib/mcp-config";
import { MpcApiError, publishEns, requestChallenge, type PublishedEns, type WalletSummary } from "@/lib/mpc-api";

/**
 * Agent names on ENS (Sepolia): `<code>.mcp.<label>.carnival.eth`. The owner picks `<label>`; the
 * signer derives `<code>` from the wallet id and writes the records that configure the guardrail MCP.
 */
declare global {
  namespace NodeJS {
    interface ProcessEnv {
      NEXT_PUBLIC_ENS_PARENT?: string;
    }
  }
}

export function getEnsParent(): string {
  return process.env.NEXT_PUBLIC_ENS_PARENT ?? "carnival.eth";
}

const LABEL_PATTERN = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;
const MIN_LABEL = 3;
const MAX_LABEL = 32;

/** The signer's label rules, checked as the user types. Returns the label to send, or why it is not valid. */
export function checkLabel(raw: string): { label: string; error: null } | { label: null; error: string } {
  const label = raw.trim().toLowerCase();
  if (label === "") {
    return { label: null, error: "Pick a label to name your agents on ENS." };
  }
  if (label.includes(".")) {
    return { label: null, error: "One label only, without dots." };
  }
  if (label.length < MIN_LABEL || label.length > MAX_LABEL) {
    return { label: null, error: `Use ${MIN_LABEL} to ${MAX_LABEL} characters.` };
  }
  if (!LABEL_PATTERN.test(label)) {
    return { label: null, error: "Use lowercase letters, digits and hyphens, not at the start or end." };
  }
  return { label, error: null };
}

/** The label used when the owner has not picked one: the first 8 hex digits of their address. */
export function defaultLabel(owner: string): string {
  return owner.toLowerCase().replace(/^0x/, "").slice(0, 8);
}

/** `<code>.mcp.<label>.<parent>` → `<label>`, or null when the name has another shape. */
export function labelFromName(name: string): string | null {
  const parts = name.split(".");
  const parent = getEnsParent().split(".");
  if (parts.length !== 3 + parent.length || parts[1] !== "mcp" || parts.slice(3).join(".") !== parent.join(".")) {
    return null;
  }
  return parts[2] ?? null;
}

export function ensAppUrl(name: string): string {
  return `https://sepolia.app.ens.domains/${name}`;
}

export function sepoliaTx(hash: string): string {
  return `https://sepolia.etherscan.io/tx/${hash}`;
}

const labelKey = (owner: string): string => `guardrail-ens-label:${owner.toLowerCase()}`;

function readStoredLabel(owner: string): string | null {
  try {
    return window.localStorage.getItem(labelKey(owner));
  } catch {
    return null;
  }
}

/**
 * The owner's ENS label, saved in this browser per owner. Until the user types one, it is prefilled
 * from the first agent that already has a name.
 */
export function useEnsLabel(owner: string, wallets: readonly WalletSummary[] | null): [string, (next: string) => void] {
  const [label, setLabel] = useState("");
  const [touched, setTouched] = useState(false);
  useEffect(() => {
    if (touched) {
      return;
    }
    const saved = readStoredLabel(owner);
    if (saved !== null) {
      setLabel(saved);
      setTouched(true);
      return;
    }
    const named = (wallets ?? []).map((w) => (w.ensName === null ? null : labelFromName(w.ensName))).find((l) => l !== null);
    if (named !== undefined && named !== null) {
      setLabel(named);
    }
  }, [owner, wallets, touched]);
  function update(next: string): void {
    setLabel(next);
    setTouched(true);
    try {
      window.localStorage.setItem(labelKey(owner), next);
    } catch {
      // Private mode or storage full: the label still applies until the page is left.
    }
  }
  return [label, update];
}

/** What a vault's ENS records were last saved with from this browser. */
export interface SavedEns {
  readonly name: string;
  readonly txHash: string;
  readonly label: string;
  readonly extensions: string;
  readonly amberSizePct: number;
  /** JSON of the thresholds last saved. Absent in saves made before thresholds went to ENS. */
  readonly thresholds?: string;
  /** Absent in saves made before the pause switch existed. */
  readonly paused?: boolean;
}

const savedKey = (vault: string): string => `guardrail-ens:${vault.toLowerCase()}`;

export function loadSavedEns(vault: string): SavedEns | null {
  try {
    const raw = window.localStorage.getItem(savedKey(vault));
    return raw === null ? null : (JSON.parse(raw) as SavedEns);
  } catch {
    return null;
  }
}

function storeSavedEns(vault: string, saved: SavedEns): void {
  try {
    window.localStorage.setItem(savedKey(vault), JSON.stringify(saved));
  } catch {
    // Not critical: only the "changed since the last save" hint depends on it.
  }
}

/** The ENS record values for the current soft-guardrail settings. */
export function ensSettings(options: McpOptions): {
  extensions: string;
  amberSizePct: number | null;
  thresholds: Record<string, number>;
} {
  const extensions = options.extensions.length === 0 ? "none" : options.extensions.join(",");
  const raw = options.numbers.amberSizePct.trim();
  const pct = /^\d+(\.\d+)?$/.test(raw) ? Number(raw) : Number.NaN;
  return { extensions, amberSizePct: pct >= 0 && pct <= 100 ? pct : null, thresholds: thresholdsFor(options) };
}

export interface SaveEnsInput {
  readonly owner: string;
  readonly walletId: string;
  readonly vault: string;
  readonly label: string;
  readonly extensions: string;
  readonly amberSizePct: number;
  readonly thresholds: Readonly<Record<string, number>>;
  readonly paused: boolean;
}

/**
 * Asks the owner to sign an `update-ens` challenge, then has the signer write the agent's records.
 * `onProgress` reports each step for the UI.
 */
export async function saveAgentToEns(
  provider: EthereumProvider,
  input: SaveEnsInput,
  onProgress: (step: string) => void,
): Promise<PublishedEns> {
  await ensureAuthorized(provider, input.owner);
  onProgress("Sign the request in your wallet (no transaction, no gas)…");
  const challenge = await requestChallenge(input.owner, "update-ens");
  const signature = await personalSign(provider, challenge, input.owner);
  onProgress("Checking the vault on Hedera and writing the records on Sepolia (about 15 to 30 seconds)…");
  const result = await publishEns(input.walletId, {
    ownerAddress: input.owner,
    challenge,
    signature,
    label: input.label,
    extensions: input.extensions,
    amberSizePct: input.amberSizePct,
    vault: input.vault,
    thresholds: input.thresholds,
    paused: input.paused,
  });
  storeSavedEns(input.vault, {
    ...result,
    label: input.label,
    extensions: input.extensions,
    amberSizePct: input.amberSizePct,
    thresholds: JSON.stringify(input.thresholds),
    paused: input.paused,
  });
  return result;
}

/** A line of text for a failed save, with what to do about it. */
export function describeEnsError(error: unknown, label: string): string {
  if (!(error instanceof MpcApiError)) {
    const text = describeError(error);
    return text.includes("could not reach the MPC server") ? `The signer is not reachable. ${text}` : text;
  }
  switch (error.code) {
    case "label_taken":
      return `The label "${label}" belongs to another owner. Pick another label.`;
    case "ens_not_configured":
      return "ENS is not configured on this signer (no ENS_WRITER_KEY). The install command below still works without a name.";
    case "invalid_label":
      return "The signer rejected the label. Use 3 to 32 lowercase letters, digits and hyphens.";
    case "name_taken":
      return "This agent's ENS name already points at another address.";
    case "not_a_vault":
      return "There is no vault contract at this address on Hedera testnet.";
    case "vault_agent_mismatch":
      return "This vault trades for a different agent wallet, so its name cannot point here.";
    case "vault_owner_mismatch":
      return "This vault belongs to another owner. Connect the vault owner's account.";
    case "not_owner":
      return "The connected account does not own this agent wallet.";
    case "invalid_challenge":
      return "The signature was not accepted (expired or another account). Try again.";
    case "vault_unreadable":
      return "The signer could not read the vault on Hedera. Try again in a moment.";
    case "ens_write_failed":
      return "Writing the records on Sepolia failed. Try again in a moment.";
    default:
      return error.message;
  }
}
