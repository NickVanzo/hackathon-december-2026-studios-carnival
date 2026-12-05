import { worstOf, type Level } from '../config.ts';
import { newsSignal, type NewsSignal } from '../news/score.ts';
import { volatilitySignal, type VolatilitySignal } from '../trading/market.ts';
import type { Quote } from '../trading/pool.ts';

export type Risk = {
  level: Level;
  signals: { news: Level; volatility: Level; liquidity?: Level };
  reasons: string[];
  news: NewsSignal;
  volatility: VolatilitySignal;
  demo: boolean;
};

/** Combines the news and market signals (and, for a sized trade, its price impact) with worst-of. */
export async function assessRisk(quote?: Quote): Promise<Risk> {
  const [news, volatility] = await Promise.all([newsSignal(), volatilitySignal()]);
  const signals: Risk['signals'] = { news: news.level, volatility: volatility.level };
  const reasons = [...news.reasons.map((r) => `news: ${r}`), ...volatility.reasons.map((r) => `volatility: ${r}`)];
  if (quote) {
    signals.liquidity = quote.impactLevel;
    reasons.push(`liquidity: ${quote.impactReason}`);
  }
  const level = worstOf(...Object.values(signals));
  return { level, signals, reasons, news, volatility, demo: news.demo || volatility.demo };
}
