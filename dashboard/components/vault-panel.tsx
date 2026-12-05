"use client";

import { useEffect, useState } from "react";

import { VaultCard } from "@/components/vault-card";
import { checkLabel, getEnsParent, useEnsLabel } from "@/lib/ens";
import { ensureAuthorized, getProvider } from "@/lib/ethereum";
import { describeError } from "@/lib/errors";
import { ensureHederaTestnet, hashscanTx, hederaReadProvider } from "@/lib/hedera";
import type { WalletSummary } from "@/lib/mpc-api";
import { createVault, DEFAULT_LIMITS, listVaults, type VaultLimits, type VaultSummary } from "@/lib/vault";

const LIMIT_FIELDS: readonly { key: keyof VaultLimits; label: string; unit: string }[] = [
  { key: "maxTradeHbar", label: "Max per trade", unit: "HBAR" },
  { key: "dailyCapHbar", label: "Daily cap", unit: "HBAR" },
  { key: "maxTradeUsdc", label: "Max per trade", unit: "USDC" },
  { key: "dailyCapUsdc", label: "Daily cap", unit: "USDC" },
  { key: "maxSlippagePercent", label: "Max slippage", unit: "%" },
];

/**
 * Guarded vaults: create one for an agent wallet (hard limits, on-chain), then manage each vault
 * on its own card: funds, limits, pause, soft guardrails and the command that connects Claude.
 */
export function VaultPanel({
  account,
  wallets,
}: {
  readonly account: string;
  readonly wallets: WalletSummary[] | null;
}) {
  const [agent, setAgent] = useState("");
  const [limits, setLimits] = useState<VaultLimits>(DEFAULT_LIMITS);
  const [gasTopUp, setGasTopUp] = useState("10");
  const [vaults, setVaults] = useState<VaultSummary[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reloadCount, setReloadCount] = useState(0);
  const [labelInput, setLabelInput] = useEnsLabel(account, wallets);
  const labelCheck = checkLabel(labelInput);

  const newest = wallets?.at(-1)?.address ?? "";
  const selectedAgent = agent || newest;

  // Reads use the public relay: no MetaMask call (or network switch) happens until a button is clicked.
  useEffect(() => {
    let active = true;
    listVaults(hederaReadProvider, account).then(
      (found) => active && setVaults(found),
      (err: unknown) => active && setError(describeError(err)),
    );
    return () => {
      active = false;
    };
  }, [account, reloadCount]);

  async function onCreate(): Promise<void> {
    const provider = getProvider();
    if (provider === undefined || selectedAgent === "") {
      setError(provider === undefined ? "MetaMask not found" : "Create an agent wallet first");
      return;
    }
    setBusy(true);
    setError(null);
    setNotice("Creating vault… confirm in MetaMask");
    try {
      await ensureAuthorized(provider, account);
      await ensureHederaTestnet(provider);
      const { vault, txHash } = await createVault(provider, account, selectedAgent, limits, gasTopUp);
      setNotice(`Vault ${vault} created (${hashscanTx(txHash)}). ${gasTopUp} HBAR sent to the agent for gas. Deposit HBAR below to start.`);
      setReloadCount((n) => n + 1);
    } catch (err) {
      setNotice(null);
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  const walletIdFor = (address: string): string | null | undefined =>
    wallets === null ? null : wallets.find((w) => w.address.toLowerCase() === address.toLowerCase())?.walletId;
  const ensNameFor = (address: string): string | null =>
    wallets?.find((w) => w.address.toLowerCase() === address.toLowerCase())?.ensName ?? null;

  return (
    <section>
      <h2>Guarded vaults</h2>
      <p className="muted">
        Two layers of guardrails. <strong>Hard</strong>: limits in the vault contract that the agent can never break; only you can
        change them, pause the agent or withdraw. <strong>Soft</strong>: the guardrail MCP tightens those limits when the news or the
        market turns risky.
      </p>

      <div className="fields">
        <label className="field">
          <span>Your ENS label (names your agents on Sepolia)</span>
          <input
            value={labelInput}
            placeholder="alice"
            maxLength={32}
            aria-invalid={labelCheck.error !== null}
            onChange={(e) => setLabelInput(e.target.value)}
          />
          {labelCheck.label !== null ? (
            <small>
              Agents become <code>{"<code>"}.mcp.{labelCheck.label}.{getEnsParent()}</code>
            </small>
          ) : (
            <small className={labelInput === "" ? "" : "error"}>{labelCheck.error}</small>
          )}
        </label>
      </div>

      <details className="card" open={vaults !== null && vaults.length === 0}>
        <summary>
          <strong>New vault</strong>
        </summary>
        <div className="fields">
          <label className="field">
            <span>Agent wallet</span>
            <select value={selectedAgent} onChange={(e) => setAgent(e.target.value)}>
              {(wallets ?? []).map((w) => (
                <option key={w.walletId} value={w.address}>
                  {w.address}
                </option>
              ))}
            </select>
          </label>
          {LIMIT_FIELDS.map(({ key, label, unit }) => (
            <label key={key} className="field">
              <span>{label}</span>
              <span className="input-unit">
                <input inputMode="decimal" value={limits[key]} onChange={(e) => setLimits({ ...limits, [key]: e.target.value })} />
                {unit}
              </span>
            </label>
          ))}
          <label className="field">
            <span>Gas for the agent</span>
            <span className="input-unit">
              <input inputMode="decimal" value={gasTopUp} onChange={(e) => setGasTopUp(e.target.value)} />
              HBAR
            </span>
          </label>
        </div>
        <button type="button" disabled={busy || selectedAgent === ""} onClick={() => void onCreate()}>
          Create vault
        </button>
        {notice !== null && <p className="notice">{notice}</p>}
        {error !== null && <p className="error">{error}</p>}
      </details>

      {vaults === null ? (
        <p className="muted">Loading vaults…</p>
      ) : vaults.length === 0 ? (
        <p className="muted">No vaults yet.</p>
      ) : (
        [...vaults].reverse().map(({ vault, agent: vaultAgent }) => (
          <VaultCard
            key={vault}
            account={account}
            vault={vault}
            agent={vaultAgent}
            walletId={walletIdFor(vaultAgent)}
            ensName={ensNameFor(vaultAgent)}
            ensLabel={labelCheck.label}
          />
        ))
      )}
    </section>
  );
}
