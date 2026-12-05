import { useEffect, useState } from "react";

import { getProvider, parseAccount, requestAccounts } from "@/lib/ethereum";
import { describeError } from "@/lib/errors";

const PROVIDER_MISSING = "MetaMask not found";

export interface AccountState {
  readonly account: string | null;
  readonly providerMissing: boolean;
  readonly error: string | null;
  readonly connect: () => Promise<void>;
  /** Signs out of the dashboard. MetaMask stays authorised, so connecting again needs no approval. */
  readonly disconnect: () => void;
}

const SIGNED_OUT_KEY = "guardrail-signed-out";

function isSignedOut(): boolean {
  try {
    return window.localStorage.getItem(SIGNED_OUT_KEY) === "1";
  } catch {
    return false;
  }
}

function rememberSignedOut(signedOut: boolean): void {
  try {
    if (signedOut) window.localStorage.setItem(SIGNED_OUT_KEY, "1");
    else window.localStorage.removeItem(SIGNED_OUT_KEY);
  } catch {
    // Private mode: the sign-out then lasts until the page is reloaded.
  }
}

/**
 * Tracks the MetaMask account. On mount it reads already-authorized accounts with `eth_accounts`
 * (no prompt), and it follows `accountsChanged`. After a sign-out it stays signed out, across
 * reloads too, until the user connects again.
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
      if (!isSignedOut()) setAccount(parseAccount(accounts));
    };
    provider.on("accountsChanged", onAccountsChanged);
    provider.request({ method: "eth_accounts" }).then(
      (accounts) => {
        if (!isSignedOut()) setAccount(parseAccount(accounts));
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
      rememberSignedOut(false);
      setAccount(next);
    } catch (err) {
      setError(describeError(err));
    }
  }

  function disconnect(): void {
    rememberSignedOut(true);
    setError(null);
    setAccount(null);
  }

  return { account, providerMissing, error, connect, disconnect };
}
