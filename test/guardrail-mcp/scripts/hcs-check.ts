// Blocked + allowed trade through the vault, each published to the HCS decision log via Nick's submitDecision.
// Usage: VAULT=... SIGNER_URL=... AGENT_CREDENTIALS=... DEMO_SCENARIO=bad_news pnpm hcs-check
import { swap } from '../src/tools.ts';
import { closeExtensions } from '../src/core/extensions.ts';

const blocked = await swap('HBAR->USDC', '15', 100);
console.log('15 HBAR:', blocked.status, '|', (blocked as any).reason ?? '', '\n  audit:', JSON.stringify(blocked.auditLog));
const allowed = await swap('HBAR->USDC', '5', 100);
const tx = (allowed as any).result?.txHash;
console.log(' 5 HBAR:', allowed.status, tx ? `https://hashscan.io/testnet/transaction/${tx}` : '', '\n  audit:', JSON.stringify(allowed.auditLog));
await closeExtensions();
