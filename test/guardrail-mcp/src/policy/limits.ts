import { config, legs, type Level, type Side } from '../config.ts';
import type { HardLimits } from '../trading/vault.ts';

export type SoftLimits = {
  level: Level;
  multiplier: number;
  allowedSides: Side[];
  HBAR: { maxTrade: number; remainingToday: number };
  USDC: { maxTrade: number; remainingToday: number };
};

export type Verdict =
  | { allowed: true; level: Level; maxAllowed: number; softLimits: SoftLimits }
  | { allowed: false; level: Level; rule: string; reason: string; maxAllowed: number; softLimits: SoftLimits };

/** Soft limits = hard limits × level multiplier. They can never exceed the hard limits. */
export function softLimits(level: Level, hard: HardLimits): SoftLimits {
  const m = config.multipliers[level];
  const allowedSides: Side[] = level === 'RED' ? ['HBAR->USDC'] : ['HBAR->USDC', 'USDC->HBAR'];
  const scale = (t: HardLimits['HBAR']) => ({ maxTrade: t.maxTrade * m, remainingToday: t.remainingToday * m });
  return { level, multiplier: m, allowedSides, HBAR: scale(hard.HBAR), USDC: scale(hard.USDC) };
}

/** Decides whether one trade passes the soft guardrails. */
export function verdict(
  side: Side,
  amountIn: number,
  level: Level,
  hard: HardLimits,
  balances?: { HBAR: string; USDC: string } | null,
): Verdict {
  const soft = softLimits(level, hard);
  const { tokenIn } = legs(side);
  const maxAllowed = Math.max(0, Math.min(soft[tokenIn].maxTrade, soft[tokenIn].remainingToday));
  const deny = (rule: string, reason: string, max = maxAllowed): Verdict => ({
    allowed: false, level, rule, reason, maxAllowed: max, softLimits: soft,
  });

  if (hard.paused) return deny('paused', 'the vault owner has paused trading', 0);
  if (!soft.allowedSides.includes(side)) {
    return deny('red_exit_only', `risk is RED: only exits (HBAR->USDC) are allowed, not ${side}`, 0);
  }
  const balance = balances ? Number(balances[tokenIn]) : Infinity;
  if (amountIn > balance) {
    return deny('insufficient_balance', `the vault holds only ${balance} ${tokenIn}`, Math.min(maxAllowed, balance));
  }
  if (amountIn > maxAllowed) {
    const why =
      level === 'GREEN'
        ? 'the hard limit or today\'s remaining allowance'
        : level === 'AMBER'
          ? `${Math.round(soft.multiplier * 100)}% of the hard limit while risk is AMBER`
          : 'exits only, up to the hard limit, while risk is RED';
    return deny('soft_size_limit', `max ${maxAllowed} ${tokenIn} per trade right now (${why})`);
  }
  return { allowed: true, level, maxAllowed, softLimits: soft };
}
