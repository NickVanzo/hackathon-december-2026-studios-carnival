import { config } from './config.ts';
import type { Headline } from './news/feeds.ts';

/**
 * Demo fixtures, switched on with DEMO_SCENARIO. Every output that used one is labelled `demo: true`.
 * - bad_news:  a severe Hedera headline → news AMBER
 * - hack:      a Hedera exploit headline → news RED
 * - vol_spike: HBAR 1h move of -5.4% → market AMBER
 * - crash:     HBAR 1h move of -11% → market RED
 */
export const scenario = config.demoScenario;

export function demoHeadlines(): Headline[] {
  const now = new Date();
  const make = (title: string): Headline => ({
    title,
    link: 'https://example.invalid/demo',
    source: 'DEMO',
    scope: 'hedera',
    publishedAt: now,
  });
  if (scenario === 'bad_news') return [make('SEC opens probe into HBAR staking products, Hedera ETF filing delayed')];
  if (scenario === 'hack') return [make('SaucerSwap exploit: attacker drains $5M from Hedera DEX pools')];
  return [];
}

export function demoPriceChangeH1(): number | undefined {
  if (scenario === 'vol_spike') return -5.4;
  if (scenario === 'crash') return -11;
  return undefined;
}
