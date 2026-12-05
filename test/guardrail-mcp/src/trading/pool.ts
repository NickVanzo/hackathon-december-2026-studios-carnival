import { formatUnits, parseAbi, parseUnits } from 'viem';

import { cached } from '../cache.ts';
import { config, legs, type Level, type Side } from '../config.ts';
import { client } from './chain.ts';

const pairAbi = parseAbi([
  'function getReserves() view returns (uint112 reserve0, uint112 reserve1, uint32 blockTimestampLast)',
  'function token0() view returns (address)',
]);
const routerAbi = parseAbi(['function getAmountsOut(uint256 amountIn, address[] path) view returns (uint256[] amounts)']);

export type Reserves = { HBAR: bigint; USDC: bigint };

/** Reads the testnet USDC/WHBAR pair reserves (token0 = USDC, checked on-chain). Cached briefly. */
export function reserves(): Promise<Reserves> {
  return cached('reserves', async () => {
    const [token0, [r0, r1]] = await Promise.all([
      client.readContract({ address: config.saucer.pair, abi: pairAbi, functionName: 'token0' }),
      client.readContract({ address: config.saucer.pair, abi: pairAbi, functionName: 'getReserves' }),
    ]);
    const usdcIsToken0 = token0.toLowerCase() === config.tokens.USDC.address.toLowerCase();
    return usdcIsToken0 ? { USDC: r0, HBAR: r1 } : { USDC: r1, HBAR: r0 };
  });
}

export type Quote = {
  side: Side;
  amountIn: string;
  amountOut: string;
  amountInRaw: bigint;
  amountOutRaw: bigint;
  executionPrice: string;
  priceImpactPct: number;
  impactLevel: Level;
  impactReason: string;
  pool: { HBAR: string; USDC: string };
};

/** Quotes a trade on SaucerSwap V1 testnet and rates its price impact. */
export async function quote(side: Side, amountIn: string): Promise<Quote> {
  const { tokenIn, tokenOut } = legs(side);
  const tIn = config.tokens[tokenIn];
  const tOut = config.tokens[tokenOut];
  const amountInRaw = parseUnits(amountIn, tIn.decimals);
  if (amountInRaw <= 0n) throw new Error('amountIn must be positive');

  const [res, amounts] = await Promise.all([
    reserves(),
    client.readContract({
      address: config.saucer.router,
      abi: routerAbi,
      functionName: 'getAmountsOut',
      args: [amountInRaw, [tIn.address, tOut.address]],
    }),
  ]);
  const amountOutRaw = amounts[amounts.length - 1] ?? 0n;
  // Price impact excluding the LP fee: how far the trade moves the pool price.
  const reserveIn = res[tokenIn];
  const priceImpactPct = (Number(amountInRaw) / Number(reserveIn + amountInRaw)) * 100;
  const { impactAmberPct, impactRedPct } = config.thresholds;
  const impactLevel: Level = priceImpactPct > impactRedPct ? 'RED' : priceImpactPct > impactAmberPct ? 'AMBER' : 'GREEN';
  const outHuman = formatUnits(amountOutRaw, tOut.decimals);
  return {
    side,
    amountIn,
    amountOut: outHuman,
    amountInRaw,
    amountOutRaw,
    executionPrice: `${(Number(outHuman) / Number(amountIn)).toPrecision(6)} ${tOut.symbol}/${tIn.symbol}`,
    priceImpactPct: Number(priceImpactPct.toFixed(4)),
    impactLevel,
    impactReason: `price impact ${priceImpactPct.toFixed(3)}% on the testnet pool (AMBER > ${impactAmberPct}%, RED > ${impactRedPct}%)`,
    pool: { HBAR: formatUnits(res.HBAR, 8), USDC: formatUnits(res.USDC, 6) },
  };
}
