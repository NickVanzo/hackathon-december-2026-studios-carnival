import { getAppKit } from "@/lib/appkit";
import { utf8ToHex } from "@/lib/hex";

/** The EIP-1193 surface the dashboard uses. Injected and WalletConnect providers both have it. */
export interface EthereumProvider {
  request(args: { method: string; params?: unknown[] }): Promise<unknown>;
}

export const WALLET_MISSING = "No wallet connected. Sign out and connect again.";

const SIGNATURE_PATTERN = /^0x[0-9a-fA-F]{130}$/;

/** The connected wallet's provider from Reown AppKit, or undefined when no wallet is connected. */
export function getProvider(): EthereumProvider | undefined {
  const provider = getAppKit().getWalletProvider();
  return provider === undefined || provider === null ? undefined : (provider as EthereumProvider);
}

/**
 * Re-confirms with the wallet, right before a signature or transaction, that `address` is still
 * one of its connected accounts. `eth_accounts` never prompts.
 *
 * @throws Error when the wallet's connected accounts don't include `address`.
 */
export async function ensureAuthorized(provider: EthereumProvider, address: string): Promise<void> {
  const accounts = await provider.request({ method: "eth_accounts" });
  const authorized = Array.isArray(accounts)
    ? accounts.some((a) => typeof a === "string" && a.toLowerCase() === address.toLowerCase())
    : false;
  if (!authorized) {
    throw new Error(
      `Your wallet is not connected as ${address}. Select that account in the wallet, ` +
        "or sign out and connect with it.",
    );
  }
}

/**
 * Signs a UTF-8 message with EIP-191 `personal_sign`.
 *
 * @returns The 0x-prefixed 65-byte signature.
 */
export async function personalSign(
  provider: EthereumProvider,
  message: string,
  address: string,
): Promise<string> {
  const signature = await provider.request({
    method: "personal_sign",
    params: [utf8ToHex(message), address],
  });
  if (typeof signature !== "string" || !SIGNATURE_PATTERN.test(signature)) {
    throw new Error(
      "The wallet returned an invalid personal_sign signature (expected 65 bytes). " +
        "Smart-account wallets are not supported: use a regular (EOA) wallet.",
    );
  }
  return signature;
}
