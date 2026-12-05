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
        Agent names on ENS:{" "}
        <code>
          {"<agent>"}.mcp.{check.label ?? fallback}.{getEnsParent()}
        </code>{" "}
        (how it works)
      </summary>
      <p className="muted">
        Every agent gets its own ENS name on Sepolia when you press Save to ENS on its card. The name
        has two parts that change:
      </p>
      <ul className="muted">
        <li>
          <code>{"<agent>"}</code> identifies one agent. It is generated from the agent&apos;s wallet.
        </li>
        <li>
          <code>{check.label ?? fallback}</code> identifies you, so all your agents sit together.{" "}
          {custom
            ? "You chose this label."
            : "It is the start of your address; you can pick a readable one below."}
        </li>
      </ul>
      <p className="muted">
        The name stores the agent&apos;s settings, so Claude needs only the name to set itself up, and
        anyone can look the agent up.
      </p>
      <label className="field">
        <span>Your own label instead of {fallback} (optional)</span>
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
      <DashboardSummary account={account} wallets={listError === null ? wallets : null} vaults={vaults} />
      <WalletHeader wallet={wallet} />
      <EnsLabelField value={labelInput} fallback={fallbackLabel} onChange={setLabelInput} />
      {wallet.busy && <p className="muted">Working…</p>}
      {wallet.error !== null && <p className="error">{wallet.error}</p>}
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
