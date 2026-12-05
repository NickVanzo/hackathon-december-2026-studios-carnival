import { config, worstOf, type Level } from '../config.ts';
import { marketSignal, newsSignal } from '../core/extensions.ts';
import type { NewsSignal } from '../news/score.ts';
import type { VolatilitySignal } from '../trading/market.ts';
import type { Quote } from '../trading/pool.ts';

export type Signal = Level | 'off';

export type Risk = {
  level: Level;
  /** 'off' = that extension is not enabled (EXTENSIONS), so the signal doesn't count. */
  signals: { news: Signal; volatility: Signal; liquidity?: Signal };
  reasons: string[];
  news: NewsSignal | null;
  volatility: VolatilitySignal | null;
  demo: boolean;
};

const enabled = (name: 'news' | 'trading') => config.extensions.includes(name);

/**
 * Asks the enabled extensions for their signals and combines them with worst-of. The liquidity
 * signal (a sized trade's price impact) comes from the Trading extension, so it counts only when
 * that extension is on. With no extension enabled, only the vault's hard limits apply.
 */
export async function assessRisk(quote?: Quote): Promise<Risk> {
  const [news, volatility] = await Promise.all([
    enabled('news') ? newsSignal() : null,
    enabled('trading') ? marketSignal() : null,
  ]);
  const signals: Risk['signals'] = { news: news?.level ?? 'off', volatility: volatility?.level ?? 'off' };
  const reasons = [...(news?.reasons ?? []).map((r) => `news: ${r}`), ...(volatility?.reasons ?? []).map((r) => `volatility: ${r}`)];
  if (quote) {
    signals.liquidity = enabled('trading') ? quote.impactLevel : 'off';
    if (enabled('trading')) reasons.push(`liquidity: ${quote.impactReason}`);
  }
  if (config.extensions.length === 0) reasons.push('no extensions enabled: soft guardrails off, only the vault\'s hard limits apply');
  const level = worstOf(...Object.values(signals).filter((s): s is Level => s !== 'off'));
  return { level, signals, reasons, news, volatility, demo: Boolean(news?.demo || volatility?.demo) };
}
