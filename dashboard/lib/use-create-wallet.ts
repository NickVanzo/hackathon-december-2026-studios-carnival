import { useState } from "react";

import { createAgentWallet } from "@/lib/create-wallet";
import { downloadJson } from "@/lib/download";
import { getProvider } from "@/lib/ethereum";
import { describeError } from "@/lib/errors";

export interface CreateWalletState {
  readonly busy: boolean;
  readonly error: string | null;
  readonly create: () => Promise<void>;
}

/**
 * Runs the create-wallet flow for `ownerAddress` and downloads the agent credentials once.
 * `onCreated` runs once the wallet exists.
 */
export function useCreateWallet(ownerAddress: string, onCreated: () => void): CreateWalletState {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function create(): Promise<void> {
    const provider = getProvider();
    if (provider === undefined) {
      setError("MetaMask not found");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const wallet = await createAgentWallet(provider, ownerAddress);
      onCreated();
      downloadJson(`agent-credentials-${wallet.walletId}.json`, wallet.agentCredentials);
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  return { busy, error, create };
}
