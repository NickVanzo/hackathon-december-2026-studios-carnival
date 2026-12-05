import { type McpOptions, validateOptions } from "@/lib/mcp-config";
import type { VaultLimits } from "@/lib/vault";

export const TAP_STEPS = ["Agent", "Spending limits", "Safety", "Soft guardrails", "Review"] as const;

export interface TapDraft {
  readonly agent: string;
  readonly limits: VaultLimits;
  readonly gasTopUp: string;
  /** Soft-guardrail settings, saved for the new vault in this browser. */
  readonly soft: McpOptions;
}

const DECIMAL = /^\d+(\.\d+)?$/;

const isPositive = (value: string): boolean => DECIMAL.test(value) && Number(value) > 0;

function validateLimits({ limits }: TapDraft): string | null {
  const pairs = [
    ["HBAR", limits.maxTradeHbar, limits.dailyCapHbar],
    ["USDC", limits.maxTradeUsdc, limits.dailyCapUsdc],
  ] as const;
  for (const [unit, maxTrade, dailyCap] of pairs) {
    if (!isPositive(maxTrade) || !isPositive(dailyCap)) {
      return `${unit} amounts must be positive numbers.`;
    }
    if (Number(dailyCap) < Number(maxTrade)) {
      return `${unit} daily cap must be at least the max per trade.`;
    }
  }
  return null;
}

function validateSafety({ limits, gasTopUp }: TapDraft): string | null {
  const slippage = limits.maxSlippagePercent;
  if (!DECIMAL.test(slippage) || Number(slippage) <= 0 || Number(slippage) > 100) {
    return "Slippage must be above 0 and at most 100.";
  }
  if (!DECIMAL.test(gasTopUp)) {
    return "Gas must be a number, 0 or more.";
  }
  return null;
}

/** Returns a short reason the step cannot proceed, or null when it is valid. */
export function validateStep(step: number, draft: TapDraft): string | null {
  switch (step) {
    case 0:
      return draft.agent === "" ? "Create a wallet first." : null;
    case 1:
      return validateLimits(draft);
    case 2:
      return validateSafety(draft);
    case 3:
      return validateOptions(draft.soft);
    default:
      return null;
  }
}
