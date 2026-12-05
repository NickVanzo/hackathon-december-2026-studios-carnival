"use client";

import { useEffect, useState } from "react";

interface Eip1193Provider {
  request(args: { method: string }): Promise<unknown>;
  on(event: "accountsChanged", handler: (accounts: string[]) => void): void;
  removeListener(event: "accountsChanged", handler: (accounts: string[]) => void): void;
}

const USER_REJECTED = 4001;

function getProvider(): Eip1193Provider | undefined {
  return (window as unknown as { ethereum?: Eip1193Provider }).ethereum;
}

function describeError(error: unknown): string {
  if (typeof error === "object" && error !== null && "code" in error) {
    if (error.code === USER_REJECTED) return "Connection request was rejected in MetaMask.";
  }
  return error instanceof Error ? error.message : "Could not connect to MetaMask.";
}

export function WalletGate() {
  const [account, setAccount] = useState<string>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    const provider = getProvider();
    if (!provider) return;
    const onAccountsChanged = (accounts: string[]) => setAccount(accounts[0]);
    provider.on("accountsChanged", onAccountsChanged);
    return () => provider.removeListener("accountsChanged", onAccountsChanged);
  }, []);

  async function connect() {
    setError(undefined);
    const provider = getProvider();
    if (!provider) {
      setError("MetaMask not found. Install the extension and reload.");
      return;
    }
    try {
      const accounts = (await provider.request({ method: "eth_requestAccounts" })) as string[];
      setAccount(accounts[0]);
    } catch (e) {
      setError(describeError(e));
    }
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 12 }}>
      {account ? (
        <button type="button" style={buttonStyle}>
          Create agent
        </button>
      ) : (
        <button type="button" style={buttonStyle} onClick={connect}>
          Connect
        </button>
      )}
      {error ? <p style={{ margin: 0, color: "#b00020" }}>{error}</p> : null}
    </div>
  );
}

const buttonStyle = {
  padding: "12px 28px",
  fontSize: 16,
  border: "1px solid #000",
  borderRadius: 8,
  background: "#fff",
  color: "#000",
  cursor: "pointer",
} as const;
