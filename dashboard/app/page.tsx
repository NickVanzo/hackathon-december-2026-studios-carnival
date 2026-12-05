"use client";

import { Hero } from "@/components/hero";
import { WalletPanel } from "@/components/wallet-panel";
import { useAccount } from "@/lib/use-account";

export default function Page() {
  const { account, providerMissing, error, connect } = useAccount();
  if (account === null) {
    return <Hero providerMissing={providerMissing} error={error} onConnect={() => void connect()} />;
  }
  return (
    <main>
      <WalletPanel key={account} account={account} />
      {error !== null && <p className="error">{error}</p>}
    </main>
  );
}
