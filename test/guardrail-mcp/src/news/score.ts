import { config, type Level } from '../config.ts';
import { demoHeadlines } from '../demo.ts';
import { fetchHeadlines, type Headline } from './feeds.ts';

/** Severe-event keywords. `SEC` is matched case-sensitively so "second" never matches. */
const SEVERE: { name: string; re: RegExp }[] = [
  { name: 'hack', re: /\bhack(s|ed|er|ers)?\b/i },
  { name: 'exploit', re: /\bexploit(s|ed)?\b/i },
  { name: 'drain', re: /\bdrain(s|ed)?\b/i },
  { name: 'breach', re: /\bbreach(es|ed)?\b/i },
  { name: 'outage', re: /\boutages?\b/i },
  { name: 'halt', re: /\bhalt(s|ed)?\b/i },
  { name: 'SEC', re: /\bSEC\b/ },
  { name: 'lawsuit', re: /\blawsuits?\b|\bsued\b/i },
  { name: 'delist', re: /\bdelist(s|ed|ing)?\b/i },
  { name: 'depeg', re: /\bde-?peg(s|ged)?\b/i },
];
/** A severe Hedera headline with one of these is RED rather than AMBER. */
const CRITICAL = new Set(['hack', 'exploit', 'drain', 'breach', 'halt']);
const HEDERA = /\b(hedera|hbar|hashgraph|saucerswap)\b/i;

export type ScoredHeadline = {
  title: string;
  source: string;
  link: string;
  publishedAt: string;
  scope: 'hedera' | 'market';
  aboutHedera: boolean;
  keywords: string[];
  severity: 'none' | 'severe' | 'critical';
};

export type NewsSignal = {
  level: Level;
  reasons: string[];
  windowHours: number;
  headlines: ScoredHeadline[];
  failedFeeds: string[];
  demo: boolean;
};

function score(h: Headline): ScoredHeadline {
  const keywords = SEVERE.filter((k) => k.re.test(h.title)).map((k) => k.name);
  const aboutHedera = h.scope === 'hedera' || HEDERA.test(h.title);
  const critical = aboutHedera && HEDERA.test(h.title) && keywords.some((k) => CRITICAL.has(k));
  return {
    title: h.title,
    source: h.source,
    link: h.link,
    publishedAt: h.publishedAt.toISOString(),
    scope: h.scope,
    aboutHedera,
    keywords,
    severity: critical ? 'critical' : keywords.length > 0 ? 'severe' : 'none',
  };
}

/**
 * One reason line for a group of headlines. It carries only our own keyword names and a count, never
 * the headline text: reasons are returned to the agent by get_risk, quote and swap, and are written
 * to the audit log, so they must not carry text an outsider wrote.
 */
function summary(kind: string, group: ScoredHeadline[]): string {
  const keywords = [...new Set(group.flatMap((h) => h.keywords))].join(', ');
  const demo = group.some((h) => h.source === 'DEMO') ? ' [DEMO]' : '';
  return `${group.length} ${kind} Hedera headline${group.length === 1 ? '' : 's'} (keywords: ${keywords})${demo}`;
}

/** Scores the last N hours of headlines into a news risk level. Deterministic: no LLM involved. */
export async function newsSignal(): Promise<NewsSignal> {
  const { headlines, failedFeeds } = await fetchHeadlines();
  const { newsWindowHours, marketSevereForAmber } = config.thresholds;
  const since = Date.now() - newsWindowHours * 3_600_000;
  const demo = demoHeadlines();
  const scored = [...demo, ...headlines].filter((h) => h.publishedAt.getTime() >= since).map(score);

  const hederaCritical = scored.filter((h) => h.severity === 'critical');
  const hederaSevere = scored.filter((h) => h.aboutHedera && h.severity === 'severe');
  const marketSevere = scored.filter((h) => !h.aboutHedera && h.severity !== 'none');

  let level: Level = 'GREEN';
  const reasons: string[] = [];
  if (hederaCritical.length > 0) {
    level = 'RED';
    reasons.push(summary('critical', hederaCritical));
  } else if (hederaSevere.length > 0) {
    level = 'AMBER';
    reasons.push(summary('severe', hederaSevere));
  } else if (marketSevere.length >= marketSevereForAmber) {
    level = 'AMBER';
    reasons.push(`${marketSevere.length} severe market-wide headlines in ${newsWindowHours}h (threshold ${marketSevereForAmber})`);
  }
  if (failedFeeds.length === config.feeds.length && level === 'GREEN') {
    level = 'AMBER'; // fail closed: no news data means we can't call it safe
    reasons.push('all news feeds unavailable');
  }
  if (reasons.length === 0) reasons.push(`no severe Hedera headlines and ${marketSevere.length} severe market headlines in ${newsWindowHours}h`);
  if (failedFeeds.length > 0) reasons.push(`${failedFeeds.length} of ${config.feeds.length} feeds unavailable`);

  return { level, reasons, windowHours: newsWindowHours, headlines: scored, failedFeeds, demo: demo.length > 0 };
}
