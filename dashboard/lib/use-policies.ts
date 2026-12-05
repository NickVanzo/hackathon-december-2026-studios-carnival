import { useEffect, useState } from "react";

import { describeError } from "@/lib/errors";
import { hederaReadProvider } from "@/lib/hedera";
import { listVaults, type VaultSummary } from "@/lib/vault";

export interface Policies {
  readonly vaults: VaultSummary[] | null;
  readonly error: string | null;
  readonly reload: () => void;
}

/** The owner's policies (vaults), read from the public relay. Bumping `reload` reads them again. */
export function usePolicies(account: string): Policies {
  const [vaults, setVaults] = useState<VaultSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reloadCount, setReloadCount] = useState(0);

  // Reads use the public relay: no MetaMask call or network switch until a button is clicked.
  useEffect(() => {
    let active = true;
    listVaults(hederaReadProvider, account).then(
      (found) => {
        if (!active) return;
        setError(null);
        setVaults(found);
      },
      (err: unknown) => active && setError(describeError(err)),
    );
    return () => {
      active = false;
    };
  }, [account, reloadCount]);

  return { vaults, error, reload: () => setReloadCount((n) => n + 1) };
}
