"use client";

import { VaultPanel } from "@/components/vault-panel";
import { WalletList } from "@/components/wallet-list";
import { useCreateWallet } from "@/lib/use-create-wallet";
import { useWallets } from "@/lib/use-wallets";

export function WalletPanel({ account }: { readonly account: string }) {
  const { wallets, error: listError, reload } = useWallets(account);
  const { busy, notice, error: createError, held, create, downloadAgain } = useCreateWallet(
    account,
    reload,
  );
  return (
    <section>
      <p>Account: {account}</p>
      <h2>Agent wallets</h2>
      {listError === null ? <WalletList wallets={wallets} /> : <p>{listError}</p>}
      <button type="button" disabled={busy} onClick={() => void create()}>
        Create agent wallet
      </button>
      {busy && <p>Working…</p>}
      {notice !== null && <p>{notice}</p>}
      {held !== null && (
        <button type="button" onClick={downloadAgain}>
          Download agent credentials again
        </button>
      )}
      {createError !== null && <p>{createError}</p>}
      <VaultPanel account={account} wallets={wallets} />
    </section>
  );
}
