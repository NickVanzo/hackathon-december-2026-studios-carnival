import { parseUnits } from 'viem';

import { config, legs, type Side } from './config.ts';
import { logDecision } from './log.ts';
import { newsSignal } from './news/score.ts';
import { softLimits, verdict } from './policy/limits.ts';
import { assessRisk } from './policy/risk.ts';
import { agentAddress, sendToVault } from './signer.ts';
import { quote as poolQuote } from './trading/pool.ts';
import { encodeSwap, hardLimits, vaultBalances } from './trading/vault.ts';

/** Plain functions behind the MCP tools, so scripts and tests can call them directly. */

export async function getNews(scope?: 'hedera' | 'market') {
  const news = await newsSignal();
  const headlines = news.headlines.filter((h) => !scope || (scope === 'hedera' ? h.aboutHedera : !h.aboutHedera));
  return {
    level: news.level,
    reasons: news.reasons,
    windowHours: news.windowHours,
    count: headlines.length,
    headlines: headlines.slice(0, 25),
    failedFeeds: news.failedFeeds,
    demo: news.demo,
  };
}

export async function getRisk() {
  const [risk, hard] = await Promise.all([assessRisk(), hardLimits()]);
  return {
    level: risk.level,
    signals: risk.signals,
    reasons: risk.reasons,
    softLimits: softLimits(risk.level, hard),
    hardLimits: hard,
    market: { priceUsd: risk.volatility.priceUsd, priceChange: risk.volatility.priceChange, liquidityUsd: risk.volatility.liquidityUsd, source: risk.volatility.source },
    note: 'Risk uses mainnet HBAR data; trades execute on the Hedera testnet pool, whose price differs.',
    demo: risk.demo,
  };
}

export async function quoteTrade(side: Side, amountIn: string) {
  const q = await poolQuote(side, amountIn);
  const [risk, hard] = await Promise.all([assessRisk(q), hardLimits()]);
  const v = verdict(side, Number(amountIn), risk.level, hard);
  const { amountInRaw: _a, amountOutRaw: _b, ...printable } = q;
  return { quote: printable, level: risk.level, signals: risk.signals, reasons: risk.reasons, verdict: v, demo: risk.demo };
}

export async function swap(side: Side, amountIn: string, maxSlippageBps: number) {
  const q = await poolQuote(side, amountIn);
  const [risk, hard] = await Promise.all([assessRisk(q), hardLimits()]);
  const v = verdict(side, Number(amountIn), risk.level, hard);
  const base = { side, amountIn, level: risk.level, signals: risk.signals, demo: risk.demo };

  if (!v.allowed) {
    await logDecision({ action: 'blocked', ...base, rule: v.rule, reason: v.reason, maxAllowed: v.maxAllowed, reasons: risk.reasons });
    return {
      status: 'BLOCKED by soft guardrail',
      rule: v.rule,
      reason: v.reason,
      maxAllowed: v.maxAllowed,
      reasons: risk.reasons,
      hint: v.maxAllowed > 0 ? `retry with amountIn <= ${v.maxAllowed}` : 'no trade in this direction is allowed right now',
      ...base,
    };
  }

  const { tokenIn, tokenOut } = legs(side);
  const minOutRaw = (q.amountOutRaw * BigInt(10_000 - maxSlippageBps)) / 10_000n;
  const topReason = (risk.reasons.find((r) => !r.includes('no severe')) ?? `${risk.level} ok`).replace(/^\w+: /, '');
  const data = encodeSwap({
    tokenIn,
    tokenOut,
    amountInRaw: parseUnits(amountIn, config.tokens[tokenIn].decimals),
    minOutRaw,
    level: risk.level,
    reason: topReason,
  });
  const result = await sendToVault(data);
  await logDecision({ action: result.mode === 'sent' ? 'swap' : 'swap-dry-run', ...base, expectedOut: q.amountOut, minOutRaw: minOutRaw.toString(), txHash: result.mode === 'sent' ? result.txHash : null });
  return {
    status: result.mode === 'sent' ? 'SENT' : 'DRY-RUN (allowed, not sent)',
    ...base,
    expectedOut: `${q.amountOut} ${tokenOut}`,
    minOut: `${Number(minOutRaw) / 10 ** config.tokens[tokenOut].decimals} ${tokenOut}`,
    priceImpactPct: q.priceImpactPct,
    result,
    note: 'The vault re-checks the hard limits on-chain and reverts if any is exceeded.',
  };
}

export async function vaultStatus() {
  const [hard, balances, agent] = await Promise.all([hardLimits(), vaultBalances(), agentAddress()]);
  return {
    vault: config.vault ?? null,
    agent,
    signer: config.signerUrl ? 'configured' : 'not configured (dry-run)',
    balances,
    hardLimits: hard,
  };
}
