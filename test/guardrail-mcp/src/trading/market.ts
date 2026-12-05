import { cached } from '../cache.ts';
import { config, type Level } from '../config.ts';
import { demoPriceChangeH1 } from '../demo.ts';

export type VolatilitySignal = {
  level: Level;
  reasons: string[];
  priceUsd: number | null;
  priceChange: { m5: number | null; h1: number | null; h6: number | null; h24: number | null };
  liquidityUsd: number | null;
  source: string;
  demo: boolean;
};

type DexPair = {
  priceUsd?: string;
  priceChange?: Partial<Record<'m5' | 'h1' | 'h6' | 'h24', number>>;
  liquidity?: { usd?: number };
};

async function fetchPair(): Promise<DexPair> {
  const response = await fetch(config.dexscreenerUrl, { signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error(`DexScreener HTTP ${response.status}`);
  const body = (await response.json()) as { pair?: DexPair; pairs?: DexPair[] };
  const pair = body.pair ?? body.pairs?.[0];
  if (!pair) throw new Error('DexScreener: pair not found');
  return pair;
}

/** Volatility signal from mainnet HBAR (testnet tokens have no market data). Fails closed to AMBER. */
export async function volatilitySignal(): Promise<VolatilitySignal> {
  const source = 'DexScreener: SaucerSwap mainnet WHBAR/USDC';
  let pair: DexPair;
  try {
    pair = await cached('dexscreener', fetchPair);
  } catch (error) {
    return {
      level: 'AMBER',
      reasons: [`market data unavailable (${(error as Error).message}), failing closed`],
      priceUsd: null,
      priceChange: { m5: null, h1: null, h6: null, h24: null },
      liquidityUsd: null,
      source,
      demo: false,
    };
  }
  const pc = pair.priceChange ?? {};
  const demoH1 = demoPriceChangeH1();
  const h1 = demoH1 ?? pc.h1 ?? null;
  const { volAmberPct, volRedPct } = config.thresholds;
  let level: Level = 'GREEN';
  const reasons: string[] = [];
  if (h1 === null) {
    level = 'AMBER';
    reasons.push('no 1h price change available, failing closed');
  } else {
    const move = Math.abs(h1);
    level = move > volRedPct ? 'RED' : move > volAmberPct ? 'AMBER' : 'GREEN';
    reasons.push(`HBAR 1h move ${h1.toFixed(2)}% (AMBER > ${volAmberPct}%, RED > ${volRedPct}%)${demoH1 !== undefined ? ' [DEMO]' : ''}`);
  }
  return {
    level,
    reasons,
    priceUsd: pair.priceUsd ? Number(pair.priceUsd) : null,
    priceChange: { m5: pc.m5 ?? null, h1, h6: pc.h6 ?? null, h24: pc.h24 ?? null },
    liquidityUsd: pair.liquidity?.usd ?? null,
    source,
    demo: demoH1 !== undefined,
  };
}
