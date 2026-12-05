// End-to-end check: MCP ↔ MPC signer ↔ Hedera testnet.
// Usage: SIGNER_URL=http://localhost:3917 AGENT_CREDENTIALS=./agent-credentials.json pnpm integration
//   Layer 1 (always): MPC-sign a chainId 296 tx and check it recovers to the wallet address. Nothing is sent.
//   Layer 2 (agent funded with testnet HBAR): associate USDC, then swap 1 HBAR → USDC on SaucerSwap V1,
//   sent straight from the agent wallet. TEST ONLY: production trades go through the GuardedVault.
import { readFile } from 'node:fs/promises';

import { encodeFunctionData, formatUnits, parseAbi, parseEther, recoverTransactionAddress, type Hex } from 'viem';

import { config } from '../src/config.ts';
import { signTransaction } from 'mpc-server';

import { buildTransaction, sendViaMpc, type AgentCredentials } from '../src/signer.ts';
import { client } from '../src/trading/chain.ts';
import { quote } from '../src/trading/pool.ts';

const creds = JSON.parse(await readFile(config.credentialsPath!, 'utf8')) as AgentCredentials;
const hashscan = (h: Hex) => `https://hashscan.io/testnet/transaction/${h}`;

console.log(`agent ${creds.address}  signer ${config.signerUrl}`);

// ---- Layer 1
const t0 = Date.now();
const tx = await buildTransaction(creds.address, { to: creds.address, value: 0n, gas: 21_000n });
const { serializedSignedTransaction } = await signTransaction({ baseUrl: config.signerUrl!, credentials: creds, transaction: tx });
const recovered = await recoverTransactionAddress({ serializedTransaction: serializedSignedTransaction as any });
const ok = recovered.toLowerCase() === creds.address.toLowerCase();
console.log(`\n[1] MPC signature for chainId ${tx.chainId}, nonce ${tx.nonce}: recovers to ${recovered} → ${ok ? 'OK' : 'MISMATCH'} (${Date.now() - t0} ms)`);
if (!ok) process.exit(1);

// ---- Layer 2 (skipped with SIGN_ONLY=1: never spends the agent's gas)
if (process.env.SIGN_ONLY) process.exit(0);
const weibar = await client.getBalance({ address: creds.address });
console.log(`\n[2] agent balance ${formatUnits(weibar, 18)} HBAR`);
if (weibar < parseEther('3')) {
  console.log(`    Fund ${creds.address} with ~10 testnet HBAR (portal faucet or MetaMask), then rerun.`);
  process.exit(0);
}

const erc20 = parseAbi(['function balanceOf(address) view returns (uint256)']);
const usdcBefore = await client.readContract({ address: config.tokens.USDC.address, abi: erc20, functionName: 'balanceOf', args: [creds.address] });

// HIP-719: an EOA associates an HTS token by calling associate() on the token address.
if (usdcBefore === 0n) {
  const assoc = await sendViaMpc({ to: config.tokens.USDC.address, data: '0x0a754de6', gas: 1_000_000n });
  const r = await client.waitForTransactionReceipt({ hash: assoc.txHash });
  console.log(`    associate USDC: ${r.status}  ${hashscan(assoc.txHash)}`);
}

const q = await quote('HBAR->USDC', '1');
const router = parseAbi(['function swapExactETHForTokens(uint256 amountOutMin, address[] path, address to, uint256 deadline) payable returns (uint256[] amounts)']);
const data = encodeFunctionData({
  abi: router,
  functionName: 'swapExactETHForTokens',
  args: [(q.amountOutRaw * 99n) / 100n, [config.tokens.HBAR.address, config.tokens.USDC.address], creds.address, BigInt(Math.floor(Date.now() / 1000) + 600)],
});
const swap = await sendViaMpc({ to: config.saucer.router, data, value: parseEther('1'), gas: 1_000_000n });
const r = await client.waitForTransactionReceipt({ hash: swap.txHash });
const usdcAfter = await client.readContract({ address: config.tokens.USDC.address, abi: erc20, functionName: 'balanceOf', args: [creds.address] });
console.log(`    swap 1 HBAR → USDC: ${r.status}  ${hashscan(swap.txHash)}`);
console.log(`    USDC balance ${formatUnits(usdcBefore, 6)} → ${formatUnits(usdcAfter, 6)} (quoted ${q.amountOut})`);
