"use client";

import { WalletPanel } from "@/components/wallet-panel";
import { useAccount } from "@/lib/use-account";

export default function Page() {
  const { account, providerMissing, error, connect } = useAccount();
  return (
    <main>
      {account === null ? (
        <section>
          <button type="button" disabled={providerMissing} onClick={() => void connect()}>
            Connect MetaMask
          </button>
          {providerMissing && <p>MetaMask not found</p>}
        </section>
      ) : (
        <WalletPanel key={account} account={account} />
      )}
      {error !== null && <p>{error}</p>}
    </main>
  );
}
