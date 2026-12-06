import type { Address } from 'viem';

/** Risk levels, ordered from safest to most restrictive. */
export const LEVELS = ['GREEN', 'AMBER', 'RED'] as const;
export type Level = (typeof LEVELS)[number];

export type Side = 'HBAR->USDC' | 'USDC->HBAR';

const env = process.env;

export const EXTENSION_NAMES = ['news', 'trading'] as const;
export type ExtensionName = (typeof EXTENSION_NAMES)[number];

/** EXTENSIONS=news,trading (default), news, trading or none. Each enabled extension adds its signals to the soft guardrails. */
function parseExtensions(raw: string | undefined): ExtensionName[] {
  if (raw === undefined || raw.trim() === '') return [...EXTENSION_NAMES];
  const names = raw.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (names.length === 1 && names[0] === 'none') return [];
  for (const n of names) {
    if (!(EXTENSION_NAMES as readonly string[]).includes(n)) throw new Error(`EXTENSIONS: unknown extension "${n}" (use news, trading or none)`);
  }
  return EXTENSION_NAMES.filter((n) => names.includes(n));
}

function num(name: string, fallback: number): number {
  const raw = env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value)) throw new Error(`${name} must be a number`);
  return value;
}

/** AMBER_SIZE_PCT is a share of the hard limits, so it can only tighten them: 0 to 100. */
function percent(name: string, fallback: number): number {
  const value = num(name, fallback);
  if (value < 0 || value > 100) throw new Error(`${name} must be between 0 and 100`);
  return value;
}

export const config = {
  rpcUrl: env.HEDERA_RPC ?? 'https://testnet.hashio.io/api',
  chainId: 296,
  vault: (env.VAULT || undefined) as Address | undefined,
  signerUrl: env.SIGNER_URL || undefined,
  /** Path of the agent shares file. AGENT_CREDENTIALS is the old name, still accepted. */
  credentialsPath: env.AGENT_SHARES || env.AGENT_CREDENTIALS || undefined,
  /** True when the agent's ENS name was paused at start-up; the co-signer enforces it on every signature. */
  ensPaused: env.GUARDRAIL_ENS_PAUSED === 'true',
  /** ENS name the configuration was loaded from (see ens.ts), if any. */
  agentName: env.AGENT_NAME?.trim() || undefined,
  demoScenario: env.DEMO_SCENARIO || undefined,
  extensions: parseExtensions(env.EXTENSIONS),
  logFile: env.GUARDRAIL_LOG ?? `${env.HOME ?? '.'}/.guardrail/decisions.jsonl`,
  cacheTtlMs: num('CACHE_TTL_MS', 120_000),

  /** SaucerSwap V1 on Hedera testnet (verified on-chain 2026-12-05). */
  saucer: {
    router: '0x0000000000000000000000000000000000004b40' as Address, // 0.0.19264 RouterV3
    pair: '0x0000000000000000000000000000000000289ab4' as Address, // 0.0.2661044 USDC/WHBAR, token0 = USDC
  },
  tokens: {
    HBAR: { symbol: 'HBAR', address: '0x0000000000000000000000000000000000003ad2' as Address, decimals: 8 }, // WHBAR 0.0.15058
    USDC: { symbol: 'USDC', address: '0x0000000000000000000000000000000000001549' as Address, decimals: 6 }, // 0.0.5449
  },

  /** Mainnet SaucerSwap WHBAR/USDC pair on DexScreener, used for the volatility signal. */
  dexscreenerUrl:
    'https://api.dexscreener.com/latest/dex/pairs/hedera/0xC5B707348dA504E9Be1bD4E21525459830e7B11d',

  feeds: [
    { url: 'https://cointelegraph.com/rss/tag/hedera', scope: 'hedera', name: 'Cointelegraph (Hedera)' },
    { url: 'https://news.google.com/rss/search?q=hedera+hbar&hl=en-US&gl=US&ceid=US:en', scope: 'hedera', name: 'Google News (Hedera)' },
    { url: 'https://cointelegraph.com/rss', scope: 'market', name: 'Cointelegraph' },
    { url: 'https://decrypt.co/feed', scope: 'market', name: 'Decrypt' },
    { url: 'https://www.theblock.co/rss.xml', scope: 'market', name: 'The Block' },
  ] as const,

  thresholds: {
    newsWindowHours: num('NEWS_WINDOW_HOURS', 6),
    marketSevereForAmber: num('MARKET_SEVERE_FOR_AMBER', 3),
    volAmberPct: num('VOL_AMBER_PCT', 3),
    volRedPct: num('VOL_RED_PCT', 8),
    impactAmberPct: num('IMPACT_AMBER_PCT', 1),
    impactRedPct: num('IMPACT_RED_PCT', 3),
  },

  /** Share of the hard limits the soft layer allows at each level. AMBER_SIZE_PCT sets how strict AMBER is. */
  multipliers: { GREEN: 1, AMBER: percent('AMBER_SIZE_PCT', 25) / 100, RED: 1 } satisfies Record<Level, number>,

  /**
   * Hard limits used only when no VAULT is configured (dry-run development).
   * Human units. With a VAULT, the limits are read from the contract instead.
   */
  fallbackHardLimits: {
    HBAR: { maxTrade: num('HARD_MAX_TRADE_HBAR', 500), dailyCap: num('HARD_DAILY_CAP_HBAR', 2000) },
    USDC: { maxTrade: num('HARD_MAX_TRADE_USDC', 1000), dailyCap: num('HARD_DAILY_CAP_USDC', 4000) },
  },
} as const;

export type TokenKey = keyof typeof config.tokens;

/** Returns the input and output token for a trade direction. */
export function legs(side: Side): { tokenIn: TokenKey; tokenOut: TokenKey } {
  return side === 'HBAR->USDC' ? { tokenIn: 'HBAR', tokenOut: 'USDC' } : { tokenIn: 'USDC', tokenOut: 'HBAR' };
}

export function isLevel(value: unknown): value is Level {
  return (LEVELS as readonly unknown[]).includes(value);
}

/** The most restrictive of several levels. A value that is not a level counts as AMBER, never as GREEN. */
export function worstOf(...levels: Level[]): Level {
  return levels.reduce<Level>((worst, l) => {
    const level = isLevel(l) ? l : 'AMBER';
    return LEVELS.indexOf(level) > LEVELS.indexOf(worst) ? level : worst;
  }, 'GREEN');
}
