"use client";

import { DashboardSummary } from "@/components/dashboard-summary";
import { useState } from "react";

import { WalletCards } from "@/components/wallet-cards";
import { checkLabel, defaultLabel, getEnsParent, useEnsLabel } from "@/lib/ens";
import { type CreateWalletState, useCreateWallet } from "@/lib/use-create-wallet";
import { usePolicies } from "@/lib/use-policies";
import { useWallets } from "@/lib/use-wallets";

function WalletHeader({ wallet }: { readonly wallet: CreateWalletState }) {
  return (
    <div className="section-head">
      <h2>Your wallets</h2>
      <button type="button" disabled={wallet.busy} onClick={() => void wallet.create()}>
        Create wallet
      </button>
    </div>
  );
}

/** Shown once the shares file has downloaded: where it went and why the path matters. */
function SharesFileWarning({ wallet }: { readonly wallet: CreateWalletState }) {
  if (wallet.savedFile === null) return null;
  return (
    <div className="warning" role="alert">
      <strong>Keep this file and note where it is saved.</strong>
      <p>
        <code>{wallet.savedFile}</code> was just downloaded, normally to your Downloads folder. It
        holds the agent&apos;s key shares and cannot be downloaded again.
      </p>
      <p>
        Claude needs the full path to this file to trade. If you move or rename it, update the
        folder under &quot;Connect to Claude&quot;. Don&apos;t share it or commit it to a
        repository.
      </p>
      <button type="button" className="link" onClick={wallet.dismissSavedFile}>
        I saved it
      </button>
    </div>
  );
}

/**
 * Agents are named `<code>.mcp.<label>.<parent>` on Sepolia. The label defaults to a short form of the
 * owner's address, so naming needs no input; the field only lets the owner pick a nicer one.
 */
function EnsLabelField({
  value,
  fallback,
  onChange,
}: {
  readonly value: string;
  readonly fallback: string;
  readonly onChange: (next: string) => void;
}) {
  const custom = value.trim() !== "";
  const check = checkLabel(custom ? value : fallback);
  return (
    <details className="ens-label">
      <summary className="muted">
        Agent names:{" "}
        <code>
          {"<agent>"}.mcp.{check.label ?? fallback}.{getEnsParent()}
        </code>
      </summary>
      <label className="field">
        <span>Custom label (optional)</span>
        <input
          id="ens-label"
          value={value}
          placeholder={fallback}
          maxLength={32}
          aria-invalid={custom && check.error !== null}
          onChange={(e) => onChange(e.target.value)}
        />
        {custom && check.error !== null && <small className="error">{check.error}</small>}
      </label>
    </details>
  );
}

/** The logged-in dashboard: the owner's agent wallets, each with its policy card. */
export function WalletPanel({ account }: { readonly account: string }) {
  const { wallets, error: listError, reload } = useWallets(account);
  const { vaults, error: policiesError, reload: reloadPolicies } = usePolicies(account);
  const wallet = useCreateWallet(account, reload);
  const [policyNotice, setPolicyNotice] = useState<string | null>(null);
  const [labelInput, setLabelInput] = useEnsLabel(account, wallets);
  const fallbackLabel = defaultLabel(account);
  // An empty field means the automatic label; an invalid custom one blocks saving until fixed.
  const ensLabel = checkLabel(labelInput.trim() === "" ? fallbackLabel : labelInput).label;

  function onPolicyCreated(message: string): void {
    setPolicyNotice(message);
    reloadPolicies();
  }

  return (
    <section>
      <DashboardSummary wallets={listError === null ? wallets : null} vaults={vaults} />
      <WalletHeader wallet={wallet} />
      <EnsLabelField value={labelInput} fallback={fallbackLabel} onChange={setLabelInput} />
      {wallet.busy && <p className="muted">Working…</p>}
      {wallet.error !== null && <p className="error">{wallet.error}</p>}
      <SharesFileWarning wallet={wallet} />
      {policyNotice !== null && <p className="notice">{policyNotice}</p>}
      {listError !== null && <p className="error">{listError}</p>}
      {policiesError !== null && <p className="error">{policiesError}</p>}
      {policiesError === null && (
        <WalletCards
          account={account}
          wallets={listError === null ? wallets : []}
          vaults={vaults}
          ensLabel={ensLabel}
          onPolicyCreated={onPolicyCreated}
        />
      )}
    </section>
  );
}
