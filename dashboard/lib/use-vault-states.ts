import { useCallback, useEffect, useState } from "react";

import { describeError } from "@/lib/errors";
import { hederaReadProvider } from "@/lib/hedera";
import { readVault, type VaultState, type VaultSummary } from "@/lib/vault";

export interface VaultReading {
  readonly state: VaultState | null;
  readonly error: string | null;
}

export interface VaultStates {
  readonly readingOf: (vault: string) => VaultReading;
  readonly refresh: (vault: string, agent: string) => void;
}

function without(map: ReadonlyMap<string, string>, key: string): ReadonlyMap<string, string> {
  const next = new Map(map);
  next.delete(key);
  return next;
}

/** On-chain state of every vault, shared by the wallets table and the vault cards. */
export function useVaultStates(vaults: readonly VaultSummary[] | null): VaultStates {
  const [states, setStates] = useState<ReadonlyMap<string, VaultState>>(new Map());
  const [errors, setErrors] = useState<ReadonlyMap<string, string>>(new Map());

  const refresh = useCallback((vault: string, agent: string) => {
    readVault(hederaReadProvider, vault, agent).then(
      (state) => {
        setStates((prev) => new Map(prev).set(vault, state));
        setErrors((prev) => without(prev, vault));
      },
      (err: unknown) => setErrors((prev) => new Map(prev).set(vault, describeError(err))),
    );
  }, []);

  useEffect(() => {
    for (const { vault, agent } of vaults ?? []) refresh(vault, agent);
  }, [vaults, refresh]);

  const readingOf = (vault: string): VaultReading => ({
    state: states.get(vault) ?? null,
    error: errors.get(vault) ?? null,
  });
  return { readingOf, refresh };
}
