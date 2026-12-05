// Regression check for the three swap outcomes against a real vault: soft block (balance), executed, reverted.
// Usage: VAULT=... SIGNER_URL=... AGENT_CREDENTIALS=... pnpm vault-paths
import { swap } from '../src/tools.ts';
import { closeExtensions } from '../src/core/extensions.ts';

const row = (label: string, r: any) =>
  console.log(`${label}\n  ${r.status}${r.rule ? ` [${r.rule}] ${r.reason}` : ''}${r.result?.txHash ? `\n  tx https://hashscan.io/testnet/transaction/${r.result.txHash} (${r.result.status})` : ''}\n  audit ${JSON.stringify(r.auditLog)}`);

row('(a) 15 HBAR, more than the vault holds', await swap('HBAR->USDC', '15', 100));
row('(b) 0.5 HBAR, 1% slippage', await swap('HBAR->USDC', '0.5', 100));
row('(c) 0.3 HBAR, 5% slippage (vault floor is 3%)', await swap('HBAR->USDC', '0.3', 500));
await closeExtensions();
