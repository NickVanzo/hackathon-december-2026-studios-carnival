import { useEffect, useState } from "react";

import { describeError } from "@/lib/errors";
import { listWallets, type WalletSummary } from "@/lib/mpc-api";

export interface WalletsState {
  readonly wallets: WalletSummary[] | null;
  readonly error: string | null;
  readonly reload: () => void;
}

/** Loads the agent wallets owned by `owner`. Bumping `reload` fetches the list again. */
export function useWallets(owner: string): WalletsState {
  const [wallets, setWallets] = useState<WalletSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reloadCount, setReloadCount] = useState(0);

  useEffect(() => {
    let active = true;
    setWallets(null);
    setError(null);
    listWallets(owner).then(
      (list) => {
        if (active) setWallets(list);
      },
      (err: unknown) => {
        if (active) setError(describeError(err));
      },
    );
    return () => {
      active = false;
    };
  }, [owner, reloadCount]);

  function reload(): void {
    setReloadCount((count) => count + 1);
  }

  return { wallets, error, reload };
}
