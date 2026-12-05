import { encodeFunctionData, formatUnits, parseAbi, zeroAddress, type Address, type Hex } from 'viem';

import { config, LEVELS, type Level, type TokenKey } from '../config.ts';
import { client, WEIBAR_PER_TINYBAR } from './chain.ts';

/**
 * The GuardedVault interface the MCP expects (contract side: packages/contracts).
 * Native HBAR is identified by address(0); HBAR amounts are in tinybars (8 dp), USDC in 6 dp.
 */
export const vaultAbi = parseAbi([
  'function maxTradeIn(address token) view returns (uint256)',
  'function dailyCapIn(address token) view returns (uint256)',
  'function spentToday(address token) view returns (uint256)',
  'function paused() view returns (bool)',
  'function swap(address tokenIn, address tokenOut, uint256 amountIn, uint256 minOut, uint8 riskLevel, bytes32 reasonCode)',
  'event GuardedSwap(address indexed tokenIn, address indexed tokenOut, uint256 amountIn, uint256 amountOut, uint8 riskLevel, bytes32 reasonCode)',
]);
const erc20Abi = parseAbi(['function balanceOf(address) view returns (uint256)']);

/** Address the vault uses for each token: native HBAR is address(0). */
export function vaultToken(key: TokenKey): Address {
  return key === 'HBAR' ? zeroAddress : config.tokens[key].address;
}

export type TokenLimits = { maxTrade: number; dailyCap: number; spentToday: number; remainingToday: number };
export type HardLimits = { source: 'vault' | 'config (no VAULT set)'; paused: boolean; HBAR: TokenLimits; USDC: TokenLimits };

/** Hard limits, read live from the vault. Without a VAULT, uses the dev fallback from config. */
export async function hardLimits(): Promise<HardLimits> {
  const vault = config.vault;
  if (!vault) {
    const f = config.fallbackHardLimits;
    const mk = (l: { maxTrade: number; dailyCap: number }): TokenLimits => ({ ...l, spentToday: 0, remainingToday: l.dailyCap });
    return { source: 'config (no VAULT set)', paused: false, HBAR: mk(f.HBAR), USDC: mk(f.USDC) };
  }
  const read = async (key: TokenKey): Promise<TokenLimits> => {
    const token = vaultToken(key);
    const d = config.tokens[key].decimals;
    const [max, cap, spent] = await Promise.all(
      (['maxTradeIn', 'dailyCapIn', 'spentToday'] as const).map((fn) =>
        client.readContract({ address: vault, abi: vaultAbi, functionName: fn, args: [token] }),
      ),
    );
    const n = (v: bigint | undefined) => Number(formatUnits(v ?? 0n, d));
    return { maxTrade: n(max), dailyCap: n(cap), spentToday: n(spent), remainingToday: Math.max(0, n(cap) - n(spent)) };
  };
  const [paused, HBAR, USDC] = await Promise.all([
    client.readContract({ address: vault, abi: vaultAbi, functionName: 'paused' }),
    read('HBAR'),
    read('USDC'),
  ]);
  return { source: 'vault', paused, HBAR, USDC };
}

/** Vault balances in human units, or null without a VAULT. */
export async function vaultBalances(): Promise<{ HBAR: string; USDC: string } | null> {
  const vault = config.vault;
  if (!vault) return null;
  const [weibar, usdc] = await Promise.all([
    client.getBalance({ address: vault }),
    client.readContract({ address: config.tokens.USDC.address, abi: erc20Abi, functionName: 'balanceOf', args: [vault] }),
  ]);
  return { HBAR: formatUnits(weibar / WEIBAR_PER_TINYBAR, 8), USDC: formatUnits(usdc, 6) };
}

/** Short ASCII reason code stored on-chain in the GuardedSwap event. */
function reasonCode(reason: string): Hex {
  const bytes = new TextEncoder().encode(reason.slice(0, 32));
  return `0x${Buffer.from(bytes).toString('hex').padEnd(64, '0')}`;
}

export function encodeSwap(args: {
  tokenIn: TokenKey;
  tokenOut: TokenKey;
  amountInRaw: bigint;
  minOutRaw: bigint;
  level: Level;
  reason: string;
}): Hex {
  return encodeFunctionData({
    abi: vaultAbi,
    functionName: 'swap',
    args: [
      vaultToken(args.tokenIn),
      vaultToken(args.tokenOut),
      args.amountInRaw,
      args.minOutRaw,
      LEVELS.indexOf(args.level),
      reasonCode(args.reason),
    ],
  });
}
