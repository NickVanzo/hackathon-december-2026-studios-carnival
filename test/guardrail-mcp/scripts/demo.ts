// One buy and one sell under the current DEMO_SCENARIO. Usage: DEMO_SCENARIO=hack pnpm demo
import { swap } from '../src/tools.ts';
import { closeExtensions } from '../src/core/extensions.ts';

const line = (label: string, r: Awaited<ReturnType<typeof swap>>) =>
  console.log(`${label}  ${r.status}  level=${r.level} ${JSON.stringify(r.signals)}${'reason' in r ? `\n    ${r.reason}` : ''}`);

console.log(`DEMO_SCENARIO=${process.env.DEMO_SCENARIO ?? '(none)'}`);
line('BUY  300 USDC->HBAR', await swap('USDC->HBAR', '300', 100));
line('SELL 100 HBAR->USDC', await swap('HBAR->USDC', '100', 100));
await closeExtensions();
