"use client";

import { useState } from "react";

import { WalletCards } from "@/components/wallet-cards";
import { checkLabel, getEnsParent, useEnsLabel } from "@/lib/ens";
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

/** The owner's ENS label: every agent is named `<code>.mcp.<label>.<parent>` on Sepolia. */
function EnsLabelField({
  value,
  onChange,
}: {
  readonly value: string;
  readonly onChange: (next: string) => void;
}) {
  const check = checkLabel(value);
  return (
    <label className="field ens-label">
      <span>Your ENS label (names your agents on Sepolia)</span>
      <input
        id="ens-label"
        value={value}
        placeholder="alice"
        maxLength={32}
        aria-invalid={value !== "" && check.error !== null}
        onChange={(e) => onChange(e.target.value)}
      />
      {check.label !== null ? (
        <small>
          Agents become{" "}
          <code>
            {"<code>"}.mcp.{check.label}.{getEnsParent()}
          </code>
        </small>
      ) : (
        <small className={value === "" ? undefined : "error"}>{check.error}</small>
      )}
    </label>
  );
}

/** The logged-in dashboard: the owner's agent wallets, each with its policy card. */
export function WalletPanel({ account }: { readonly account: string }) {
  const { wallets, error: listError, reload } = useWallets(account);
  const { vaults, error: policiesError, reload: reloadPolicies } = usePolicies(account);
  const wallet = useCreateWallet(account, reload);
  const [policyNotice, setPolicyNotice] = useState<string | null>(null);
  const [labelInput, setLabelInput] = useEnsLabel(account, wallets);

  function onPolicyCreated(message: string): void {
    setPolicyNotice(message);
    reloadPolicies();
  }

  return (
    <section>
      <WalletHeader wallet={wallet} />
      <EnsLabelField value={labelInput} onChange={setLabelInput} />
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
          ensLabel={checkLabel(labelInput).label}
          onPolicyCreated={onPolicyCreated}
        />
      )}
    </section>
  );
}
