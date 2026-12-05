import { worstOf, type Level } from '../config.ts';
import { marketSignal, newsSignal } from '../core/extensions.ts';
import type { NewsSignal } from '../news/score.ts';
import type { VolatilitySignal } from '../trading/market.ts';
import type { Quote } from '../trading/pool.ts';

export type Risk = {
  level: Level;
  signals: { news: Level; volatility: Level; liquidity?: Level };
  reasons: string[];
  news: NewsSignal;
  volatility: VolatilitySignal;
  demo: boolean;
};

/** Asks the News and Trading extensions for their signals and combines them (plus a sized trade's price impact) with worst-of. */
export async function assessRisk(quote?: Quote): Promise<Risk> {
  const [news, volatility] = await Promise.all([newsSignal(), marketSignal()]);
  const signals: Risk['signals'] = { news: news.level, volatility: volatility.level };
  const reasons = [...news.reasons.map((r) => `news: ${r}`), ...volatility.reasons.map((r) => `volatility: ${r}`)];
  if (quote) {
    signals.liquidity = quote.impactLevel;
    reasons.push(`liquidity: ${quote.impactReason}`);
  }
  const level = worstOf(...Object.values(signals));
  return { level, signals, reasons, news, volatility, demo: news.demo || volatility.demo };
}
