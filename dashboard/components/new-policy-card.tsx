"use client";

import { useState } from "react";

import { TapWizard } from "@/components/tap-wizard";
import type { WalletSummary } from "@/lib/mpc-api";
import { shortAddress } from "@/lib/short-address";

/** A wallet with no policy yet: its address, and a wizard that creates its first policy. */
export function NewPolicyCard({
  account,
  wallet,
  onCreated,
}: {
  readonly account: string;
  readonly wallet: WalletSummary;
  readonly onCreated: (message: string) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <article className="card">
      <header className="card-head">
        <h3>
          <a
            href={`https://hashscan.io/testnet/account/${wallet.address}`}
            target="_blank"
            rel="noreferrer"
            title={wallet.address}
          >
            {shortAddress(wallet.address)}
          </a>
        </h3>
      </header>
      {open ? (
        <TapWizard
          account={account}
          wallets={[wallet]}
          onCreated={onCreated}
          onCancel={() => setOpen(false)}
        />
      ) : (
        <div className="empty-card">
          <p className="muted">No policy yet: this agent can&apos;t trade.</p>
          <button type="button" onClick={() => setOpen(true)}>
            Add policy
          </button>
        </div>
      )}
    </article>
  );
}
