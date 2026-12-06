import { useState } from "react";

import { ensureAuthorized, type EthereumProvider, getProvider, WALLET_MISSING } from "@/lib/ethereum";
import { describeError } from "@/lib/errors";
import { ensureHederaTestnet, hashscanTx } from "@/lib/hedera";

/** Sends one owner transaction; resolves true once it is mined, false if it failed. */
export type RunVaultAction = (
  label: string,
  action: (provider: EthereumProvider) => Promise<string>,
) => Promise<boolean>;

export interface VaultAction {
  readonly busy: boolean;
  readonly notice: string | null;
  readonly error: string | null;
  readonly run: RunVaultAction;
}

async function sendWithWallet(
  account: string,
  action: (provider: EthereumProvider) => Promise<string>,
): Promise<string> {
  const provider = getProvider();
  if (provider === undefined) {
    throw new Error(WALLET_MISSING);
  }
  await ensureAuthorized(provider, account);
  await ensureHederaTestnet(provider);
  return action(provider);
}

/** Runs wallet transactions for `account` on Hedera testnet; `onDone` runs after each success. */
export function useVaultAction(account: string, onDone: () => void): VaultAction {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run: RunVaultAction = async (label, action) => {
    setBusy(true);
    setError(null);
    setNotice(`${label}… confirm in your wallet`);
    try {
      const txHash = await sendWithWallet(account, action);
      setNotice(`${label}: done (${hashscanTx(txHash)})`);
      onDone();
      return true;
    } catch (err) {
      setNotice(null);
      setError(describeError(err));
      return false;
    } finally {
      setBusy(false);
    }
  };

  return { busy, notice, error, run };
}
