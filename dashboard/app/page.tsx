"use client";

import Link from "next/link";
import { useState } from "react";

import { Hero } from "@/components/hero";
import { WalletPanel } from "@/components/wallet-panel";
import { shortAddress } from "@/lib/short-address";
import { useAccount } from "@/lib/use-account";

export default function Page() {
  const { account, providerMissing, error, connect, disconnect } = useAccount();
  const [onHero, setOnHero] = useState(false);
  const showHero = (show: boolean) => {
    setOnHero(show);
    window.scrollTo(0, 0);
  };
  if (account === null || onHero) {
    return (
      <Hero
        providerMissing={providerMissing}
        connected={account !== null}
        error={error}
        onConnect={account === null ? () => void connect() : () => showHero(false)}
      />
    );
  }
  return (
    <main>
      <nav className="topbar">
        <button type="button" className="secondary" onClick={() => showHero(true)}>
          ← Home
        </button>
        <Link href="/agent">Look up an agent</Link>
        <span className="topbar-account">
          <span className="muted" title={account}>
            {shortAddress(account)}
          </span>
          <button type="button" className="secondary" onClick={disconnect}>
            Sign out
          </button>
        </span>
      </nav>
      <WalletPanel key={account} account={account} />
      {error !== null && <p className="error">{error}</p>}
    </main>
  );
}
