// Calls the tool functions directly against live data. Usage: pnpm smoke [DEMO_SCENARIO=hack]
import { getNews, getRisk, quoteTrade, swap, vaultStatus } from '../src/tools.ts';
import { closeExtensions } from '../src/core/extensions.ts';

const show = (title: string, value: unknown) => console.log(`\n===== ${title}\n${JSON.stringify(value, null, 2)}`);

const news = await getNews();
show('get_news (top 5)', { ...news, headlines: news.headlines.slice(0, 5) });
show('get_risk', await getRisk());
show('quote HBAR->USDC 200', await quoteTrade('HBAR->USDC', '200'));
show('swap USDC->HBAR 100 (dry-run)', await swap('USDC->HBAR', '100', 100));
show('swap HBAR->USDC 5000 (over the hard limit)', await swap('HBAR->USDC', '5000', 100));
show('vault_status', await vaultStatus());
await closeExtensions();
