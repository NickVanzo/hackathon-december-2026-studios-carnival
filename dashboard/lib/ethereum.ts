import { utf8ToHex } from "@/lib/hex";

export interface EthereumProvider {
  request(args: { method: string; params?: unknown[] }): Promise<unknown>;
  on(event: "accountsChanged", listener: (accounts: unknown) => void): void;
  removeListener(event: "accountsChanged", listener: (accounts: unknown) => void): void;
}

declare global {
  interface Window {
    ethereum?: EthereumProvider;
  }
}

const ADDRESS_PATTERN = /^0x[0-9a-fA-F]{40}$/;
const SIGNATURE_PATTERN = /^0x[0-9a-fA-F]{130}$/;

export function getProvider(): EthereumProvider | undefined {
  return window.ethereum;
}

/**
 * Returns the first account in an `accounts` value from MetaMask, or null when there is none.
 */
export function parseAccount(value: unknown): string | null {
  if (!Array.isArray(value)) {
    return null;
  }
  const accounts: unknown[] = value;
  const first = accounts[0];
  return typeof first === "string" && ADDRESS_PATTERN.test(first) ? first : null;
}

export async function requestAccounts(provider: EthereumProvider): Promise<string | null> {
  return parseAccount(await provider.request({ method: "eth_requestAccounts" }));
}

/**
 * Re-confirms with MetaMask, right before a signature or transaction, that `address` is still
 * authorized for this site. `eth_requestAccounts` does not prompt when it already is, and it
 * prompts (unlock or reconnect) when it isn't, which avoids MetaMask's 4100 "not authorized" error.
 *
 * @throws Error when MetaMask authorizes accounts that don't include `address`.
 */
export async function ensureAuthorized(provider: EthereumProvider, address: string): Promise<void> {
  const accounts = await provider.request({ method: "eth_requestAccounts" });
  const authorized = Array.isArray(accounts)
    ? accounts.some((a) => typeof a === "string" && a.toLowerCase() === address.toLowerCase())
    : false;
  if (!authorized) {
    throw new Error(
      `MetaMask has not authorized ${address} for this site. Select that account in MetaMask, ` +
        "or connect it under MetaMask > Connected sites, then reload.",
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
    throw new Error("MetaMask returned an invalid personal_sign signature (expected 65 bytes)");
  }
  return signature;
}
