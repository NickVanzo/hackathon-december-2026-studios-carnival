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
    }
  }
}

const DEFAULT_FACTORY = "0x736f93f5515fcfdd2910969039fd592f9a8b642d"; // Hedera testnet
const SELECTOR = {
  create: "0x0b82c05f", // create(address,uint256[4],uint16)
  vaultCount: "0x9038ff80", // vaultCount(address)
  vaultsOf: "0x8ede304e", // vaultsOf(address,uint256)
  agent: "0xf5ff5c76", // agent()
} as const;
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

/** The guardrail MCP on npm (test/guardrail-mcp on main). */
export const MCP_PACKAGE = "hedera-guardrail-mcp";

/** Extension MCPs the core can use for soft guardrails. Each one adds its signals; none = hard limits only. */
export const EXTENSIONS = [
  { id: "news", label: "News", detail: "Hedera + crypto headlines (hacks, exploits, SEC...)" },
  { id: "trading", label: "Trading", detail: "HBAR volatility + pool price impact" },
] as const;
export type ExtensionId = (typeof EXTENSIONS)[number]["id"];

export const DEMO_SCENARIOS = ["", "bad_news", "hack", "vol_spike", "crash"] as const;
export type DemoScenario = (typeof DEMO_SCENARIOS)[number];

export interface McpOptions {
  readonly extensions: readonly ExtensionId[];
  readonly demoScenario: DemoScenario;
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
  if (slippageBps <= 0n || slippageBps > 10_000n) {
    throw new Error("max slippage must be between 0 and 100%");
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

/** The command that installs the guardrail core MCP for this vault in Claude Code. */
export function installCommand(vault: string, signerUrl: string, credentialsFile: string, options: McpOptions): string {
  const extensions = options.extensions.length === 0 ? "none" : options.extensions.join(",");
  return [
    "claude mcp add guardrail \\",
    `  -e VAULT=${vault} \\`,
    `  -e SIGNER_URL=${signerUrl} \\`,
    `  -e AGENT_CREDENTIALS=$HOME/Downloads/${credentialsFile} \\`,
    `  -e EXTENSIONS=${extensions} \\`,
    ...(options.demoScenario === "" ? [] : [`  -e DEMO_SCENARIO=${options.demoScenario} \\`]),
    `  -- npx -y ${MCP_PACKAGE}`,
  ].join("\n");
}

/** A read-only extension on its own, without the core (no vault, no trading). */
export function standaloneCommand(extension: ExtensionId): string {
  return `claude mcp add guardrail-${extension} -- npx -y ${MCP_PACKAGE} ${extension}`;
}
