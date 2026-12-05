import { config } from './config.ts';

const entries = new Map<string, { at: number; value: Promise<unknown> }>();

/** Memoises an async fetch for `config.cacheTtlMs`. Failed fetches are not cached. */
export function cached<T>(key: string, load: () => Promise<T>): Promise<T> {
  const hit = entries.get(key);
  if (hit && Date.now() - hit.at < config.cacheTtlMs) return hit.value as Promise<T>;
  const value = load();
  entries.set(key, { at: Date.now(), value });
  value.catch(() => entries.delete(key));
  return value;
}
