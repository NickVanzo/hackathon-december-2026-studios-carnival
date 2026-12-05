// Layer 3: the MCP tools against a real GuardedVault on testnet.
// Usage: VAULT=0x... SIGNER_URL=... AGENT_CREDENTIALS=... pnpm vault-e2e
import { readFile } from 'node:fs/promises';

import { decodeErrorResult, decodeEventLog, parseUnits, type Abi, type Address, type Hex } from 'viem';

import { config } from '../src/config.ts';
import { agentAddress } from '../src/signer.ts';
import { swap, vaultStatus } from '../src/tools.ts';
import { closeExtensions } from '../src/core/extensions.ts';
import { client } from '../src/trading/chain.ts';
import { encodeSwap, vaultAbi } from '../src/trading/vault.ts';

const vault = config.vault!;
const show = (t: string, v: unknown) => console.log(`\n===== ${t}\n${typeof v === 'string' ? v : JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x), 2)}`);

show('vault_status (hard limits read on-chain)', await vaultStatus());

// 1. GREEN trade through the MCP → MPC → vault → SaucerSwap
const ok = process.env.SKIP_SWAP ? { status: 'skipped', level: '-', result: null } : await swap('HBAR->USDC', '2', 100);
show('swap 2 HBAR via MCP', { status: ok.status, level: ok.level, result: (ok as any).result });
if ((ok as any).result?.mode === 'sent') {
  const receipt = await client.waitForTransactionReceipt({ hash: (ok as any).result.txHash });
  const ev = receipt.logs
    .map((l) => { try { return decodeEventLog({ abi: vaultAbi, data: l.data, topics: l.topics }); } catch { return null; } })
    .find((e) => e?.eventName === 'GuardedSwap');
  show('receipt', { status: receipt.status, gasUsed: receipt.gasUsed.toString(), GuardedSwap: ev?.args, hashscan: `https://hashscan.io/testnet/transaction/${receipt.transactionHash}` });
}

// 2. Hard rule, MCP bypassed: an agent calling the vault directly over the max trade (20 HBAR).
//    Simulated with eth_call from the agent address, so no gas is spent.
const agent = (await agentAddress()) as Address;
const vaultErrors = JSON.parse(await readFile(new URL('../../guardrail-vault/out/GuardedVault.sol/GuardedVault.json', import.meta.url), 'utf8')).abi as Abi;
let failures = 0;
/** eth_call from `from`; passes only if the vault reverts with exactly `expected` (custom error name). */
const tryCall = async (label: string, from: Address, data: Hex, expected: string) => {
  const res = (await fetch(config.rpcUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ from, to: vault, data }, 'latest'] }),
  }).then((r) => r.json())) as { error?: { data?: Hex }; result?: Hex };
  const raw = res.error?.data;
  let got = res.error ? 'revert without data' : 'NO REVERT';
  if (raw && raw !== '0x') {
    const d = decodeErrorResult({ abi: vaultErrors, data: raw });
    got = `${d.errorName}(${(d.args ?? []).map(String).join(', ')})`;
  }
  const pass = got.startsWith(expected + '(');
  if (!pass) failures++;
  show(label, `${pass ? 'PASS' : 'FAIL'}: ${got} (expected ${expected})`);
};
const overMax = encodeSwap({ tokenIn: 'HBAR', tokenOut: 'USDC', amountInRaw: parseUnits('25', 8), minOutRaw: 1n, level: 'GREEN', reason: 'bypass test' });
await tryCall('HARD: agent bypasses MCP, 25 HBAR > max 20', agent, overMax, 'OverMaxTrade');
const looseSlippage = encodeSwap({ tokenIn: 'HBAR', tokenOut: 'USDC', amountInRaw: parseUnits('1', 8), minOutRaw: 1n, level: 'GREEN', reason: 'slippage test' });
await tryCall('HARD: minOut = 1 (slippage cap 3%)', agent, looseSlippage, 'SlippageTooLoose');
const deployment = JSON.parse(await readFile(new URL('../../guardrail-vault/deployment.testnet.json', import.meta.url), 'utf8'));
await tryCall('HARD: owner (not agent) calls swap', deployment.owner, looseSlippage, 'NotAgent');
if (failures > 0) { await closeExtensions(); process.exit(1); }
await closeExtensions();
