import type { EthereumProvider } from "@/lib/ethereum";
import { ethCall, sendTransaction, toUnits, waitForReceipt } from "@/lib/hedera";

/**
 * GuardedVault + VaultFactory (test/guardrail-vault on feat/guardrail-mcp). Hand-encoded ABI calls,
 * so the dashboard needs no web3 library. HBAR limits are in tinybars (8 dp), USDC limits in 6 dp,
 * and HBAR sent with a transaction is in weibars (18 dp) on the JSON-RPC side.
 */
declare global {
  namespace NodeJS {
    interface ProcessEnv {
      NEXT_PUBLIC_VAULT_FACTORY?: string;
      NEXT_PUBLIC_HCS_TOPIC?: string;
    }
  }
}

const DEFAULT_FACTORY = "0x736f93f5515fcfdd2910969039fd592f9a8b642d"; // Hedera testnet
const SELECTOR = {
  create: "0x0b82c05f", // create(address,uint256[4],uint16)
  vaultCount: "0x9038ff80", // vaultCount(address)
  vaultsOf: "0x8ede304e", // vaultsOf(address,uint256)
  agent: "0xf5ff5c76", // agent()
  owner: "0x8da5cb5b", // owner()
  paused: "0x5c975abb", // paused()
  maxSlippageBps: "0xc4aa7395", // maxSlippageBps()
  maxTradeIn: "0x2374ef0d", // maxTradeIn(address)
  dailyCapIn: "0x87349da6", // dailyCapIn(address)
  spentToday: "0x8aeac501", // spentToday(address)
  setLimits: "0xa08d5654", // setLimits(address,uint256,uint256)
  setMaxSlippageBps: "0x823cf670", // setMaxSlippageBps(uint16)
  pause: "0x8456cb59", // pause()
  unpause: "0x3f4ba83a", // unpause()
  withdraw: "0x69328dec", // withdraw(address,uint256,address)
  balanceOf: "0x70a08231", // balanceOf(address)
} as const;
/** The contract accepts any value, and at 100% its slippage floor is zero, so the dashboard stops at 10%. */
const MAX_SLIPPAGE_BPS = 1_000n;
const GUARDED_SWAP_TOPIC = "0xe8633a1bdad8fcbc166a36749a248ff085dd26ea409b1c33e0f2447e11aaee66";
const MIRROR_NODE = "https://testnet.mirrornode.hedera.com";
const OWNER_TX_GAS = 150_000n;

/** The vault's two assets, as the contract sees them: HBAR is address(0) in tinybars, USDC is the HTS token 0.0.5449. */
export const TOKENS = {
  HBAR: { address: "0x0000000000000000000000000000000000000000", decimals: 8 },
  USDC: { address: "0x0000000000000000000000000000000000001549", decimals: 6 },
} as const;
export type TokenSymbol = keyof typeof TOKENS;
const VAULT_CREATED_TOPIC = "0x897c133dfbfe1f6239e98b4ffd7e4f6c86a62350a131a7a37790419f58af02f9";
const CREATE_GAS = 4_000_000n;
const DEPOSIT_GAS = 100_000n;
const WEIBAR_DECIMALS = 18;

export interface VaultLimits {
  readonly maxTradeHbar: string;
  readonly dailyCapHbar: string;
  readonly maxTradeUsdc: string;
  readonly dailyCapUsdc: string;
  readonly maxSlippagePercent: string;
}

export const DEFAULT_LIMITS: VaultLimits = {
  maxTradeHbar: "20",
  dailyCapHbar: "50",
  maxTradeUsdc: "50",
  dailyCapUsdc: "100",
  maxSlippagePercent: "3",
};

export function getFactoryAddress(): string {
  return process.env.NEXT_PUBLIC_VAULT_FACTORY ?? DEFAULT_FACTORY;
}

const word = (hex: string): string => hex.replace(/^0x/, "").toLowerCase().padStart(64, "0");
const uintWord = (value: bigint): string => word(value.toString(16));
const addressFromWord = (hex: string): string => `0x${hex.replace(/^0x/, "").slice(-40)}`;

/** Creates a vault owned by `owner` for `agent`, forwarding `gasTopUpHbar` to the agent. Returns the vault address. */
export async function createVault(
  provider: EthereumProvider,
  owner: string,
  agent: string,
  limits: VaultLimits,
  gasTopUpHbar: string,
): Promise<{ vault: string; txHash: string }> {
  const slippageBps = BigInt(Math.round(Number(limits.maxSlippagePercent) * 100));
  if (slippageBps <= 0n || slippageBps > MAX_SLIPPAGE_BPS) {
    throw new Error("max slippage must be above 0 and at most 10%");
  }
  const data =
    SELECTOR.create +
    word(agent) +
    uintWord(toUnits(limits.maxTradeHbar, 8)) +
    uintWord(toUnits(limits.dailyCapHbar, 8)) +
    uintWord(toUnits(limits.maxTradeUsdc, 6)) +
    uintWord(toUnits(limits.dailyCapUsdc, 6)) +
    uintWord(slippageBps);
  const txHash = await sendTransaction(provider, {
    from: owner,
    to: getFactoryAddress(),
    data,
    value: toUnits(gasTopUpHbar, WEIBAR_DECIMALS),
    gas: CREATE_GAS,
  });
  const receipt = await waitForReceipt(provider, txHash);
  const created = receipt.logs.find((log) => log.topics[0]?.toLowerCase() === VAULT_CREATED_TOPIC);
  if (created === undefined) {
    throw new Error("vault created, but the VaultCreated event was not found in the receipt");
  }
  // VaultCreated(address indexed owner, address indexed agent, address vault): vault is the data word.
  return { vault: addressFromWord(created.data), txHash };
}

export async function deposit(provider: EthereumProvider, owner: string, vault: string, amountHbar: string): Promise<string> {
  const txHash = await sendTransaction(provider, {
    from: owner,
    to: vault,
    value: toUnits(amountHbar, WEIBAR_DECIMALS),
    gas: DEPOSIT_GAS,
  });
  await waitForReceipt(provider, txHash);
  return txHash;
}

export interface VaultSummary {
  readonly vault: string;
  readonly agent: string;
}

/** The owner's vaults, read from the factory, each with the agent it trades for. */
export async function listVaults(provider: EthereumProvider, owner: string): Promise<VaultSummary[]> {
  const factory = getFactoryAddress();
  const count = Number(BigInt(await ethCall(provider, factory, SELECTOR.vaultCount + word(owner))));
  const vaults = await Promise.all(
    Array.from({ length: count }, async (_, i) =>
      addressFromWord(await ethCall(provider, factory, SELECTOR.vaultsOf + word(owner) + uintWord(BigInt(i)))),
    ),
  );
  return Promise.all(
    vaults.map(async (vault) => ({ vault, agent: addressFromWord(await ethCall(provider, vault, SELECTOR.agent)) })),
  );
}

/**
 * The vault's agent and owner, or null when the address does not answer like a vault (no contract
 * there returns empty data).
 */
export async function readVaultRoles(provider: EthereumProvider, vault: string): Promise<{ agent: string; owner: string } | null> {
  const [agent, owner] = await Promise.all([ethCall(provider, vault, SELECTOR.agent), ethCall(provider, vault, SELECTOR.owner)]);
  const isWord = (hex: string): boolean => /^0x[0-9a-fA-F]{64}$/.test(hex);
  return isWord(agent) && isWord(owner) ? { agent: addressFromWord(agent), owner: addressFromWord(owner) } : null;
}

/** The guardrail audit log on Hedera Consensus Service (the signer's HCS topic). */
export function getHcsTopic(): string {
  return process.env.NEXT_PUBLIC_HCS_TOPIC ?? "0.0.11749002";
}

/** Formats integer units with `decimals` places, without trailing zeros: 1250000n, 6 → "1.25". */
export function fromUnits(value: bigint, decimals: number): string {
  const base = 10n ** BigInt(decimals);
  const fraction = (value % base).toString().padStart(decimals, "0").replace(/0+$/, "");
  return fraction === "" ? (value / base).toString() : `${value / base}.${fraction}`;
}

const uintAt = async (provider: EthereumProvider, to: string, data: string): Promise<bigint> =>
  BigInt(await ethCall(provider, to, data));

export interface TokenLimits {
  readonly maxTrade: string;
  readonly dailyCap: string;
  readonly spentToday: string;
}

export interface VaultState {
  readonly balances: Readonly<Record<TokenSymbol, string>>;
  readonly limits: Readonly<Record<TokenSymbol, TokenLimits>>;
  readonly paused: boolean;
  readonly maxSlippagePercent: string;
  readonly agentGasHbar: string;
}

/** Everything the vault card shows, read on-chain in one go. */
export async function readVault(provider: EthereumProvider, vault: string, agent: string): Promise<VaultState> {
  const balanceOf = async (address: string): Promise<bigint> => {
    const weibars = await provider.request({ method: "eth_getBalance", params: [address, "latest"] });
    return typeof weibars === "string" ? BigInt(weibars) / 10n ** 10n : 0n; // weibars → tinybars
  };
  const limitsFor = async (symbol: TokenSymbol): Promise<TokenLimits> => {
    const { address, decimals } = TOKENS[symbol];
    const [maxTrade, dailyCap, spent] = await Promise.all([
      uintAt(provider, vault, SELECTOR.maxTradeIn + word(address)),
      uintAt(provider, vault, SELECTOR.dailyCapIn + word(address)),
      uintAt(provider, vault, SELECTOR.spentToday + word(address)),
    ]);
    return { maxTrade: fromUnits(maxTrade, decimals), dailyCap: fromUnits(dailyCap, decimals), spentToday: fromUnits(spent, decimals) };
  };
  const [hbar, usdc, hbarLimits, usdcLimits, paused, slippageBps, agentGas] = await Promise.all([
    balanceOf(vault),
    uintAt(provider, TOKENS.USDC.address, SELECTOR.balanceOf + word(vault)),
    limitsFor("HBAR"),
    limitsFor("USDC"),
    uintAt(provider, vault, SELECTOR.paused),
    uintAt(provider, vault, SELECTOR.maxSlippageBps),
    balanceOf(agent),
  ]);
  return {
    balances: { HBAR: fromUnits(hbar, 8), USDC: fromUnits(usdc, 6) },
    limits: { HBAR: hbarLimits, USDC: usdcLimits },
    paused: paused !== 0n,
    maxSlippagePercent: fromUnits(slippageBps, 2),
    agentGasHbar: fromUnits(agentGas, 8),
  };
}

async function ownerTx(provider: EthereumProvider, owner: string, vault: string, data: string): Promise<string> {
  const txHash = await sendTransaction(provider, { from: owner, to: vault, data, gas: OWNER_TX_GAS });
  await waitForReceipt(provider, txHash);
  return txHash;
}

export function setPaused(provider: EthereumProvider, owner: string, vault: string, paused: boolean): Promise<string> {
  return ownerTx(provider, owner, vault, paused ? SELECTOR.pause : SELECTOR.unpause);
}

export function setTokenLimits(
  provider: EthereumProvider,
  owner: string,
  vault: string,
  symbol: TokenSymbol,
  maxTrade: string,
  dailyCap: string,
): Promise<string> {
  const { address, decimals } = TOKENS[symbol];
  return ownerTx(
    provider,
    owner,
    vault,
    SELECTOR.setLimits + word(address) + uintWord(toUnits(maxTrade, decimals)) + uintWord(toUnits(dailyCap, decimals)),
  );
}

export function setMaxSlippage(provider: EthereumProvider, owner: string, vault: string, percent: string): Promise<string> {
  const bps = toUnits(percent, 2);
  if (bps === 0n || bps > MAX_SLIPPAGE_BPS) {
    throw new Error("max slippage must be above 0 and at most 10%");
  }
  return ownerTx(provider, owner, vault, SELECTOR.setMaxSlippageBps + uintWord(bps));
}

/** Sends `amount` of `symbol` from the vault back to the owner. */
export function withdraw(provider: EthereumProvider, owner: string, vault: string, symbol: TokenSymbol, amount: string): Promise<string> {
  const { address, decimals } = TOKENS[symbol];
  return ownerTx(provider, owner, vault, SELECTOR.withdraw + word(address) + uintWord(toUnits(amount, decimals)) + word(owner));
}

export interface AgentTrade {
  readonly time: Date;
  readonly side: string;
  readonly amountIn: string;
  readonly amountOut: string;
  readonly level: "GREEN" | "AMBER" | "RED";
  readonly reason: string;
  readonly txHash: string;
}

const LEVEL_NAMES = ["GREEN", "AMBER", "RED"] as const;

function bytes32ToText(hex: string): string {
  const bytes = hex.match(/../g) ?? [];
  return bytes.map((b) => String.fromCharCode(parseInt(b, 16))).join("").replace(/\0+$/, "");
}

/** The vault's latest GuardedSwap events from the Hedera mirror node: every trade the agent made. */
export async function recentTrades(vault: string, limit = 10): Promise<AgentTrade[]> {
  // The mirror node filters by topic only within a time range, so fetch the latest logs and keep the swaps.
  const url = `${MIRROR_NODE}/api/v1/contracts/${vault}/results/logs?order=desc&limit=50`;
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`mirror node: HTTP ${response.status}`);
  }
  const payload = (await response.json()) as { logs?: { topics: string[]; data: string; timestamp: string; transaction_hash: string }[] };
  const swaps = (payload.logs ?? []).filter((log) => log.topics[0]?.toLowerCase() === GUARDED_SWAP_TOPIC).slice(0, limit);
  return swaps.map((log) => {
    const data = log.data.replace(/^0x/, "");
    const at = (i: number): string => data.slice(i * 64, (i + 1) * 64);
    const hbarIn = BigInt(log.topics[1] ?? "0x0") === 0n;
    return {
      time: new Date(Number(log.timestamp.split(".")[0]) * 1000),
      side: hbarIn ? "HBAR → USDC" : "USDC → HBAR",
      amountIn: `${fromUnits(BigInt(`0x${at(0) || "0"}`), hbarIn ? 8 : 6)} ${hbarIn ? "HBAR" : "USDC"}`,
      amountOut: `${fromUnits(BigInt(`0x${at(1) || "0"}`), hbarIn ? 6 : 8)} ${hbarIn ? "USDC" : "HBAR"}`,
      level: LEVEL_NAMES[Number(BigInt(`0x${at(2) || "0"}`))] ?? "RED",
      reason: bytes32ToText(at(3)),
      txHash: log.transaction_hash,
    };
  });
}
