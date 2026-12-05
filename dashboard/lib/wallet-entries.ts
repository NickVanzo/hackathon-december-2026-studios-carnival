import type { WalletSummary } from "@/lib/mpc-api";
import type { VaultSummary } from "@/lib/vault";

/** One row of the wallets table and one slide of the carousel. */
export type WalletEntry =
  | {
      readonly kind: "vault";
      readonly key: string;
      readonly vault: string;
      readonly agent: string;
      /** undefined when the agent's wallet is not on this signer. */
      readonly walletId: string | undefined;
      /** The agent's ENS name on the signer's record, or null when it has none. */
      readonly ensName: string | null;
    }
  | { readonly kind: "wallet"; readonly key: string; readonly wallet: WalletSummary };

const sameAddress = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

/**
 * Wallets newest first, each as its policies (or as itself when it has none), then the policies
 * whose agent wallet is not on this signer.
 */
export function walletEntries(
  wallets: readonly WalletSummary[],
  vaults: readonly VaultSummary[],
): WalletEntry[] {
  const entries: WalletEntry[] = [];
  for (const wallet of [...wallets].reverse()) {
    const own = vaults.filter((v) => sameAddress(v.agent, wallet.address));
    if (own.length === 0) {
      entries.push({ kind: "wallet", key: wallet.walletId, wallet });
    }
    for (const { vault, agent } of own) {
      entries.push({
        kind: "vault",
        key: vault,
        vault,
        agent,
        walletId: wallet.walletId,
        ensName: wallet.ensName,
      });
    }
  }
  for (const { vault, agent } of vaults) {
    if (!wallets.some((w) => sameAddress(w.address, agent))) {
      entries.push({ kind: "vault", key: vault, vault, agent, walletId: undefined, ensName: null });
    }
  }
  return entries;
}

/** The agent wallet address an entry is about. */
export function entryAddress(entry: WalletEntry): string {
  return entry.kind === "vault" ? entry.agent : entry.wallet.address;
}
