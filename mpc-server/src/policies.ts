import type { TransactionSerializable } from 'viem';

import type { WalletRecord } from '#src/wallets/store.ts';

export type PolicyDecision = { allowed: true } | { allowed: false; rule: string; reason: string };

/**
 * Decides whether a wallet may sign a transaction. No rules are defined yet, so every
 * transaction is allowed; this is the seam where spending and destination rules will be checked.
 *
 * @param _wallet - The wallet that would sign the transaction.
 * @param _tx - The transaction to evaluate.
 * @returns `{ allowed: true }` for every transaction.
 */
export function evaluatePolicies(
  _wallet: WalletRecord,
  _tx: TransactionSerializable,
): PolicyDecision {
  return { allowed: true };
}
