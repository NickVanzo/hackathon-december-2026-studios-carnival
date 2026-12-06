import type { EthereumProvider } from "@/lib/ethereum";
import { isRecord } from "@/lib/guards";

/** Hedera testnet as a wallet sees it: chain 296, HBAR with 18 decimals on the JSON-RPC side. */
export const HEDERA_TESTNET = {
  chainId: "0x128",
  chainName: "Hedera Testnet",
  nativeCurrency: { name: "HBAR", symbol: "HBAR", decimals: 18 },
  rpcUrls: ["https://testnet.hashio.io/api"],
  blockExplorerUrls: ["https://hashscan.io/testnet"],
} as const;

const UNKNOWN_CHAIN = 4902;
const RECEIPT_POLL_MS = 2_000;
const RECEIPT_TIMEOUT_MS = 120_000;

export interface Receipt {
  readonly status: string;
  readonly logs: readonly { readonly topics: readonly string[]; readonly data: string }[];
}

/**
 * Switches the wallet to Hedera testnet, adding the network first if the wallet doesn't know it.
 * Does nothing when the wallet is already there, which is always the case over WalletConnect: the
 * session is opened on Hedera testnet only.
 */
export async function ensureHederaTestnet(provider: EthereumProvider): Promise<void> {
  const current = await provider.request({ method: "eth_chainId" });
  if (typeof current === "string" && BigInt(current) === BigInt(HEDERA_TESTNET.chainId)) {
    return;
  }
  try {
    await provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId: HEDERA_TESTNET.chainId }] });
  } catch (err) {
    if (!isRecord(err) || err["code"] !== UNKNOWN_CHAIN) {
      throw err;
    }
    await provider.request({ method: "wallet_addEthereumChain", params: [HEDERA_TESTNET] });
  }
}

export async function ethCall(provider: EthereumProvider, to: string, data: string): Promise<string> {
  const result = await provider.request({ method: "eth_call", params: [{ to, data }, "latest"] });
  if (typeof result !== "string") {
    throw new Error("eth_call returned no data");
  }
  return result;
}

export async function sendTransaction(
  provider: EthereumProvider,
  tx: { from: string; to: string; data?: string; value?: bigint; gas: bigint },
): Promise<string> {
  const hash = await provider.request({
    method: "eth_sendTransaction",
    params: [
      {
        from: tx.from,
        to: tx.to,
        data: tx.data ?? "0x",
        value: `0x${(tx.value ?? 0n).toString(16)}`,
        gas: `0x${tx.gas.toString(16)}`,
      },
    ],
  });
  if (typeof hash !== "string") {
    throw new Error("The wallet returned no transaction hash");
  }
  return hash;
}

/** Polls until the transaction is mined. Throws if it reverted or takes longer than two minutes. */
export async function waitForReceipt(provider: EthereumProvider, hash: string): Promise<Receipt> {
  const deadline = Date.now() + RECEIPT_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const receipt = await provider.request({ method: "eth_getTransactionReceipt", params: [hash] });
    if (isRecord(receipt) && typeof receipt["status"] === "string") {
      const logs = Array.isArray(receipt["logs"]) ? (receipt["logs"] as Receipt["logs"]) : [];
      if (receipt["status"] !== "0x1") {
        throw new Error(`transaction ${hash} reverted`);
      }
      return { status: receipt["status"], logs };
    }
    await new Promise((resolve) => setTimeout(resolve, RECEIPT_POLL_MS));
  }
  throw new Error(`transaction ${hash} was not mined within two minutes`);
}

/** Parses a decimal string such as "12.5" into integer units with `decimals` places. */
export function toUnits(amount: string, decimals: number): bigint {
  const match = /^(\d+)(?:\.(\d+))?$/.exec(amount.trim());
  if (match === null) {
    throw new Error(`"${amount}" is not a positive number`);
  }
  const fraction = (match[2] ?? "").slice(0, decimals).padEnd(decimals, "0");
  return BigInt(match[1] ?? "0") * 10n ** BigInt(decimals) + BigInt(fraction === "" ? "0" : fraction);
}

/**
 * A read-only provider on Hedera testnet's public JSON-RPC relay, for `eth_call` and receipts.
 * Reads go here instead of the wallet, so loading the page never asks the wallet for anything.
 */
export const hederaReadProvider: EthereumProvider = {
  async request({ method, params = [] }) {
    const response = await fetch(HEDERA_TESTNET.rpcUrls[0], {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    const payload: unknown = await response.json();
    if (!isRecord(payload) || !response.ok) {
      throw new Error(`Hedera RPC ${method} failed (HTTP ${response.status})`);
    }
    if (isRecord(payload["error"])) {
      throw new Error(`Hedera RPC ${method}: ${String(payload["error"]["message"])}`);
    }
    return payload["result"];
  },
};

export function hashscanTx(hash: string): string {
  return `https://hashscan.io/testnet/transaction/${hash}`;
}
