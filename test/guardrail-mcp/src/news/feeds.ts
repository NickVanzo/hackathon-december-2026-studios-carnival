import { XMLParser } from 'fast-xml-parser';

import { cached } from '../cache.ts';
import { config } from '../config.ts';

export type Headline = {
  title: string;
  link: string;
  source: string;
  scope: 'hedera' | 'market';
  publishedAt: Date;
};

export type FeedResult = { headlines: Headline[]; failedFeeds: string[] };

const parser = new XMLParser({ ignoreAttributes: true, processEntities: true, htmlEntities: true });
const FETCH_TIMEOUT_MS = 10_000;

type RssItem = { title?: unknown; link?: unknown; pubDate?: unknown; source?: unknown };

function text(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number') return String(value);
  if (value && typeof value === 'object' && '#text' in value) return text((value as { '#text': unknown })['#text']);
  return '';
}

async function fetchFeed(feed: (typeof config.feeds)[number]): Promise<Headline[]> {
  const response = await fetch(feed.url, {
    headers: { 'user-agent': 'Mozilla/5.0 (compatible; guardrail-mcp/0.1)' },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`${feed.name}: HTTP ${response.status}`);
  return parseFeed(feed, await response.text());
}

/**
 * Parses one RSS document. Throws when the body is not RSS (a bot-check or error page served with
 * HTTP 200), or when it has items but none can be read, so that feed counts as failed, not as quiet.
 */
export function parseFeed(feed: { name: string; scope: Headline['scope'] }, body: string): Headline[] {
  const doc = parser.parse(body);
  const channel = doc?.rss?.channel;
  if (channel === undefined || channel === null || typeof channel !== 'object') throw new Error(`${feed.name}: not an RSS feed`);
  const raw: RssItem | RssItem[] | undefined = channel.item;
  const items = raw === undefined ? [] : Array.isArray(raw) ? raw : [raw];
  const headlines = parseItems(feed, items);
  if (items.length > 0 && headlines.length === 0) throw new Error(`${feed.name}: no readable items`);
  return headlines;
}

function parseItems(feed: { name: string; scope: Headline['scope'] }, items: RssItem[]): Headline[] {
  return items.flatMap((item) => {
    const title = text(item.title);
    const publishedAt = new Date(text(item.pubDate));
    if (!title || Number.isNaN(publishedAt.getTime())) return [];
    const source = text(item.source) || feed.name;
    return [{ title, link: text(item.link), source, scope: feed.scope, publishedAt }];
  });
}

function normalise(title: string): string {
  return title.toLowerCase().replace(/\s+-\s+[^-]+$/, '').replace(/[^a-z0-9]+/g, ' ').trim();
}

/** Fetches every configured feed (cached), drops duplicates and sorts newest first. One failing feed never fails the rest. */
export function fetchHeadlines(): Promise<FeedResult> {
  return cached('news', async () => {
    const results = await Promise.allSettled(config.feeds.map(fetchFeed));
    const failedFeeds: string[] = [];
    const seen = new Set<string>();
    const headlines: Headline[] = [];
    results.forEach((result, i) => {
      if (result.status === 'rejected') {
        failedFeeds.push(config.feeds[i]!.name);
        return;
      }
      for (const h of result.value) {
        const key = normalise(h.title);
        if (seen.has(key)) continue;
        seen.add(key);
        headlines.push(h);
      }
    });
    headlines.sort((a, b) => b.publishedAt.getTime() - a.publishedAt.getTime());
    return { headlines, failedFeeds };
  });
}
