"use client";

import { useState } from "react";

import { WalletCards } from "@/components/wallet-cards";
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

/** The logged-in dashboard: the owner's agent wallets, each with its policy card. */
export function WalletPanel({ account }: { readonly account: string }) {
  const { wallets, error: listError, reload } = useWallets(account);
  const { vaults, error: policiesError, reload: reloadPolicies } = usePolicies(account);
  const wallet = useCreateWallet(account, reload);
  const [policyNotice, setPolicyNotice] = useState<string | null>(null);

  function onPolicyCreated(message: string): void {
    setPolicyNotice(message);
    reloadPolicies();
  }

  return (
    <section>
      <WalletHeader wallet={wallet} />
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
          onPolicyCreated={onPolicyCreated}
        />
      )}
    </section>
  );
}
