import { useEffect, useState } from "react";

import { getAppKit } from "@/lib/appkit";
import { describeError } from "@/lib/errors";

export interface AccountState {
  readonly account: string | null;
  readonly error: string | null;
  /** Opens the Reown wallet picker (browser wallets, or a WalletConnect QR code). */
  readonly connect: () => Promise<void>;
  /** Ends the wallet session, so the next connect asks the wallet again. */
  readonly disconnect: () => Promise<void>;
}

/**
 * Tracks the connected wallet account through Reown AppKit. AppKit restores the last session on
 * load without prompting, and reports account switches and disconnects made in the wallet.
 */
export function useAccount(): AccountState {
  const [account, setAccount] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const sync = (state: { address?: string | undefined; isConnected: boolean } | undefined): void => {
      setAccount(state?.isConnected === true && state.address !== undefined ? state.address : null);
    };
    const appKit = getAppKit();
    sync(appKit.getAccount("eip155"));
    return appKit.subscribeAccount(sync, "eip155");
  }, []);

  async function run(action: () => Promise<unknown>): Promise<void> {
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(describeError(err));
    }
  }

  return {
    account,
    error,
    connect: () => run(() => getAppKit().open()),
    disconnect: () => run(() => getAppKit().disconnect()),
  };
}
