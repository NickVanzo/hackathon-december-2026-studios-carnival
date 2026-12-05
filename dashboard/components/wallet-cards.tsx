"use client";

import { useState } from "react";

import { FundsDialog } from "@/components/funds-dialog";
import { NewPolicyCard } from "@/components/new-policy-card";
import { VaultCard } from "@/components/vault-card";
import { WalletCarousel } from "@/components/wallet-carousel";
import { WalletTable } from "@/components/wallet-table";
import type { WalletSummary } from "@/lib/mpc-api";
import { useVaultStates, type VaultStates } from "@/lib/use-vault-states";
import type { VaultSummary } from "@/lib/vault";
import { walletEntries, type WalletEntry } from "@/lib/wallet-entries";

type VaultEntry = Extract<WalletEntry, { kind: "vault" }>;

interface Props {
  readonly account: string;
  readonly wallets: WalletSummary[] | null;
  readonly vaults: VaultSummary[] | null;
  /** The owner's ENS label, or null while it is empty or invalid. */
  readonly ensLabel: string | null;
  readonly onPolicyCreated: (message: string) => void;
}

/** The agent wallets as a table, then the selected wallet's card in a carousel below it. */
export function WalletCards({ account, wallets, vaults, ensLabel, onPolicyCreated }: Props) {
  const vaultStates = useVaultStates(vaults);
  const [selected, setSelected] = useState(0);
  const [funds, setFunds] = useState<VaultEntry | null>(null);
  if (wallets === null || vaults === null) {
    return <p className="muted">Loading wallets…</p>;
  }
  if (wallets.length === 0 && vaults.length === 0) {
    return <p className="muted">No wallets yet. Create one to start: it makes the agent's MPC wallet and downloads its shares file, which the server never shows again.</p>;
  }
  const entries = walletEntries(wallets, vaults);
  const index = Math.min(selected, entries.length - 1);
  const slides = entries.map((entry) => ({
    key: entry.key,
    content: (
      <EntryCard
        entry={entry}
        account={account}
        ensLabel={ensLabel}
        vaultStates={vaultStates}
        onPolicyCreated={onPolicyCreated}
      />
    ),
  }));
  function onRow(i: number): void {
    setSelected(i);
    const entry = entries[i];
    if (entry?.kind === "vault") setFunds(entry);
  }
  return (
    <>
      <WalletTable
        entries={entries}
        readingOf={vaultStates.readingOf}
        selected={index}
        onSelect={onRow}
      />
      <WalletCarousel slides={slides} index={index} onIndex={setSelected} />
      {funds !== null && (
        <FundsDialog
          account={account}
          vault={funds.vault}
          agent={funds.agent}
          onClose={() => setFunds(null)}
          onDone={() => vaultStates.refresh(funds.vault, funds.agent)}
        />
      )}
    </>
  );
}

function EntryCard({
  entry,
  account,
  ensLabel,
  vaultStates,
  onPolicyCreated,
}: {
  readonly entry: WalletEntry;
  readonly account: string;
  readonly ensLabel: string | null;
  readonly vaultStates: VaultStates;
  readonly onPolicyCreated: (message: string) => void;
}) {
  if (entry.kind === "wallet") {
    return <NewPolicyCard account={account} wallet={entry.wallet} onCreated={onPolicyCreated} />;
  }
  const { state, error } = vaultStates.readingOf(entry.vault);
  return (
    <VaultCard
      account={account}
      vault={entry.vault}
      agent={entry.agent}
      walletId={entry.walletId}
      ensName={entry.ensName}
      ensLabel={ensLabel}
      state={state}
      readError={error}
      onRefresh={() => vaultStates.refresh(entry.vault, entry.agent)}
    />
  );
}
