import { useEffect, useState } from "react";

import { getProvider, parseAccount, requestAccounts } from "@/lib/ethereum";
import { describeError } from "@/lib/errors";

const PROVIDER_MISSING = "MetaMask not found";

export interface AccountState {
  readonly account: string | null;
  readonly providerMissing: boolean;
  readonly error: string | null;
  readonly connect: () => Promise<void>;
}

/**
 * Tracks the MetaMask account. On mount it reads already-authorized accounts with `eth_accounts`
 * (no prompt), and it follows `accountsChanged`.
 */
export function useAccount(): AccountState {
  const [account, setAccount] = useState<string | null>(null);
  const [providerMissing, setProviderMissing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const provider = getProvider();
    if (provider === undefined) {
      setProviderMissing(true);
      return;
    }
    const onAccountsChanged = (accounts: unknown): void => {
      setAccount(parseAccount(accounts));
    };
    provider.on("accountsChanged", onAccountsChanged);
    provider.request({ method: "eth_accounts" }).then(
      (accounts) => {
        setAccount(parseAccount(accounts));
      },
      (err: unknown) => {
        setError(describeError(err));
      },
    );
    return () => provider.removeListener("accountsChanged", onAccountsChanged);
  }, []);

  async function connect(): Promise<void> {
    const provider = getProvider();
    if (provider === undefined) {
      setError(PROVIDER_MISSING);
      return;
    }
    setError(null);
    try {
      const next = await requestAccounts(provider);
      if (next === null) {
        setError("MetaMask returned no accounts");
        return;
      }
      setAccount(next);
    } catch (err) {
      setError(describeError(err));
    }
  }

  return { account, providerMissing, error, connect };
}
