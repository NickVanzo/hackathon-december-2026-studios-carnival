import { useState } from "react";

import { createAgentWallet } from "@/lib/create-wallet";
import { downloadJson } from "@/lib/download";
import { getProvider, WALLET_MISSING } from "@/lib/ethereum";
import { describeError } from "@/lib/errors";

export interface CreateWalletState {
  readonly busy: boolean;
  readonly error: string | null;
  /** The shares file this browser just downloaded, until the owner dismisses the warning. */
  readonly savedFile: string | null;
  readonly dismissSavedFile: () => void;
  readonly create: () => Promise<void>;
}

/**
 * Runs the create-wallet flow for `ownerAddress` and downloads the agent shares file once.
 * `onCreated` runs once the wallet exists.
 */
export function useCreateWallet(ownerAddress: string, onCreated: () => void): CreateWalletState {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedFile, setSavedFile] = useState<string | null>(null);

  async function create(): Promise<void> {
    const provider = getProvider();
    if (provider === undefined) {
      setError(WALLET_MISSING);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const wallet = await createAgentWallet(provider, ownerAddress);
      onCreated();
      const fileName = `agent-shares-${wallet.walletId}.json`;
      downloadJson(fileName, wallet.agentCredentials);
      setSavedFile(fileName);
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  return { busy, error, savedFile, dismissSavedFile: () => setSavedFile(null), create };
}
