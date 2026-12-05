import { useState } from "react";

import { createAgentWallet } from "@/lib/create-wallet";
import { downloadJson } from "@/lib/download";
import { getProvider } from "@/lib/ethereum";
import { describeError } from "@/lib/errors";

export interface HeldCredentials {
  readonly fileName: string;
  readonly credentials: Record<string, unknown>;
}

export interface CreateWalletState {
  readonly busy: boolean;
  readonly notice: string | null;
  readonly error: string | null;
  readonly held: HeldCredentials | null;
  readonly create: () => Promise<void>;
  readonly downloadAgain: () => void;
}

/**
 * Runs the create-wallet flow for `ownerAddress`.
 *
 * The agent credentials are held in component state until the page is left, so they can be
 * downloaded again. `onCreated` runs once the wallet exists.
 */
export function useCreateWallet(ownerAddress: string, onCreated: () => void): CreateWalletState {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [held, setHeld] = useState<HeldCredentials | null>(null);

  async function create(): Promise<void> {
    const provider = getProvider();
    if (provider === undefined) {
      setError("MetaMask not found");
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    setHeld(null);
    try {
      const wallet = await createAgentWallet(provider, ownerAddress);
      const saved: HeldCredentials = {
        fileName: `agent-credentials-${wallet.walletId}.json`,
        credentials: wallet.agentCredentials,
      };
      setHeld(saved);
      setNotice(
        `Wallet ${wallet.address} created. Save ${saved.fileName} and give it to the agent. ` +
          "It cannot be downloaded again after you leave this page.",
      );
      onCreated();
      downloadJson(saved.fileName, saved.credentials);
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  function downloadAgain(): void {
    if (held === null) {
      return;
    }
    try {
      downloadJson(held.fileName, held.credentials);
    } catch (err) {
      setError(describeError(err));
    }
  }

  return { busy, notice, error, held, create, downloadAgain };
}
