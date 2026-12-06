// Fail-closed behaviour of the soft guardrails. Run with `pnpm test` (node:test through tsx, no network).
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { worstOf, type Level } from './config.ts';
import { assertQuote, assertSignal, extensionEnv } from './core/extensions.ts';
import { findSharesFile } from './ens.ts';
import { parseFeed } from './news/feeds.ts';
import { verdict } from './policy/limits.ts';
import type { HardLimits } from './trading/vault.ts';

const feed = { name: 'Test feed', scope: 'market' } as const;

test('worstOf picks the most restrictive level', () => {
  assert.equal(worstOf(), 'GREEN');
  assert.equal(worstOf('GREEN', 'AMBER'), 'AMBER');
  assert.equal(worstOf('AMBER', 'RED', 'GREEN'), 'RED');
});

test('worstOf treats an unknown level as AMBER, never GREEN', () => {
  assert.equal(worstOf('PURPLE' as Level), 'AMBER');
  assert.equal(worstOf('red' as Level, 'GREEN'), 'AMBER');
  assert.equal(worstOf(undefined as unknown as Level, 'RED'), 'RED');
});

test('an extension answer that is not a signal is rejected', () => {
  for (const bad of [{}, null, 'GREEN', { level: 'PURPLE', reasons: [], demo: false }, { level: 'red', reasons: [], demo: false }, { level: 'GREEN', reasons: 'ok', demo: false }, { level: 'GREEN', reasons: [1], demo: false }, { level: 'GREEN', reasons: [] }]) {
    assert.throws(() => assertSignal('stub', bad), /invalid signal/);
  }
  assert.doesNotThrow(() => assertSignal('stub', { level: 'GREEN', reasons: ['quiet'], demo: false, extra: 1 }));
});

test('a quote without a known impact level or whole raw amounts is rejected', () => {
  const good = { impactLevel: 'GREEN', impactReason: 'low', amountInRaw: '100', amountOutRaw: '245' };
  assert.doesNotThrow(() => assertQuote(good));
  assert.throws(() => assertQuote({ ...good, impactLevel: 'LOW' }), /invalid quote/);
  assert.throws(() => assertQuote({ ...good, amountOutRaw: '1.5' }), /invalid quote/);
  assert.throws(() => assertQuote({ ...good, amountOutRaw: 245 }), /invalid quote/);
});

test('extensions do not inherit secrets or the signer configuration', () => {
  const env = extensionEnv({ PATH: '/bin', AGENT_SHARES: '/secret/shares.json', AGENT_CREDENTIALS: '/old.json', SIGNER_URL: 'https://signer', SOME_API_KEY: 'k', DEMO_SCENARIO: 'hack', VOL_RED_PCT: '12' });
  assert.equal(env.DEMO_SCENARIO, 'hack');
  assert.equal(env.VOL_RED_PCT, '12');
  for (const key of ['AGENT_SHARES', 'AGENT_CREDENTIALS', 'SIGNER_URL', 'SOME_API_KEY']) assert.equal(env[key], undefined);
});

test('a page that is not RSS makes the feed fail', () => {
  assert.throws(() => parseFeed(feed, '<html><body>Checking your browser…</body></html>'), /not an RSS feed/);
  assert.throws(() => parseFeed(feed, ''), /not an RSS feed/);
});

test('a feed whose items cannot be read fails; an empty feed does not', () => {
  assert.throws(() => parseFeed(feed, '<rss><channel><title>x</title><item><title>No date</title></item></channel></rss>'), /no readable items/);
  assert.deepEqual(parseFeed(feed, '<rss><channel><title>x</title></channel></rss>'), []);
  const [headline] = parseFeed(feed, '<rss><channel><item><title>Hedera ships</title><link>https://e.x</link><pubDate>Sat, 05 Dec 2026 10:00:00 GMT</pubDate></item></channel></rss>');
  assert.equal(headline?.title, 'Hedera ships');
  assert.equal(headline?.source, 'Test feed');
});

test('AMBER cuts the trade size, RED allows only exits', () => {
  const hard = { paused: false, HBAR: { maxTrade: 20, dailyCap: 50, remainingToday: 50 }, USDC: { maxTrade: 50, dailyCap: 100, remainingToday: 100 } } as unknown as HardLimits;
  const amber = verdict('HBAR->USDC', 8, 'AMBER', hard);
  assert.equal(amber.allowed, false);
  assert.equal(amber.maxAllowed, 5);
  assert.equal(verdict('HBAR->USDC', 5, 'AMBER', hard).allowed, true);
  assert.equal(verdict('USDC->HBAR', 1, 'RED', hard).allowed, false);
  assert.equal(verdict('HBAR->USDC', 20, 'RED', hard).allowed, true);
});

test('the shares file is found from the name, and only when it is this agent\'s', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'guardrail-shares-'));
  const mine = '0x35Fa5D87E703402711a888d8a72dd1dA3Af245D4';
  const other = '0x0C7EDBF7EF6BfafA6d6DC57d9F4fAbeE2E418DF6';
  try {
    const name = '67c8bbe5.mcp.alice.carnival.eth';
    assert.equal(await findSharesFile(name, mine, [dir]), null);
    await writeFile(join(dir, 'agent-shares-67c8bbe5-0000.json'), JSON.stringify({ address: other }));
    await writeFile(join(dir, 'agent-shares-67c8bbe5-1111 (1).json'), 'not json');
    await writeFile(join(dir, 'agent-shares-aaaaaaaa-2222.json'), JSON.stringify({ address: mine }));
    assert.equal(await findSharesFile(name, mine, [dir]), null);
    await writeFile(join(dir, 'agent-shares-67c8bbe5-51c1.json'), JSON.stringify({ address: mine.toLowerCase() }));
    assert.equal(await findSharesFile(name, mine, [join(dir, 'missing'), dir]), join(dir, 'agent-shares-67c8bbe5-51c1.json'));
    assert.equal(await findSharesFile('../../etc.mcp.alice.carnival.eth', mine, [dir]), null);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
