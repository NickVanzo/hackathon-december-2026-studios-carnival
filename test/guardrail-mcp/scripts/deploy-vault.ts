// Deploys VaultFactory, creates a GuardedVault for the agent (what the website's Create button does),
// and deposits HBAR. The deployer plays the user (vault owner).
// Usage: put DEPLOYER_PRIVATE_KEY=0x... in test/guardrail-vault/.env (never committed), then
//   AGENT_ADDRESS=0x... pnpm deploy-vault
import { readFile, writeFile } from 'node:fs/promises';

import { createWalletClient, decodeEventLog, http, parseEther, type Abi, type Address, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

import { config } from '../src/config.ts';
import { client, hederaTestnet } from '../src/trading/chain.ts';

const VAULT_DIR = new URL('../../guardrail-vault/', import.meta.url);
const env = Object.fromEntries(
  (await readFile(new URL('.env', VAULT_DIR), 'utf8'))
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'))
    .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
);
const pk = env.DEPLOYER_PRIVATE_KEY as Hex | undefined;
if (!pk) throw new Error('DEPLOYER_PRIVATE_KEY missing in test/guardrail-vault/.env');
const agent = process.env.AGENT_ADDRESS as Address | undefined;
if (!agent) throw new Error('AGENT_ADDRESS is required');

const artifact = async (name: string) => {
  const json = JSON.parse(await readFile(new URL(`out/${name}.sol/${name}.json`, VAULT_DIR), 'utf8'));
  return { abi: json.abi as Abi, bytecode: json.bytecode.object as Hex };
};
const factoryArt = await artifact('VaultFactory');
const vaultArt = await artifact('GuardedVault');

const account = privateKeyToAccount(pk.startsWith('0x') ? pk : (`0x${pk}` as Hex));
const wallet = createWalletClient({ account, chain: hederaTestnet, transport: http(config.rpcUrl) });
console.log(`owner (deployer) ${account.address}\nagent ${agent}`);

// Test-sized hard limits so every rule can be exercised with little HBAR.
const LIMITS = [20n * 10n ** 8n, 50n * 10n ** 8n, 50n * 10n ** 6n, 100n * 10n ** 6n] as const; // 20/50 HBAR, 50/100 USDC
const MAX_SLIPPAGE_BPS = 300;

const deployHash = await wallet.deployContract({
  abi: factoryArt.abi,
  bytecode: factoryArt.bytecode,
  args: [config.saucer.router, config.tokens.HBAR.address, config.tokens.USDC.address],
  gas: 4_000_000n,
});
const deployed = await client.waitForTransactionReceipt({ hash: deployHash });
const factory = deployed.contractAddress!;
console.log(`VaultFactory ${factory}  (${deployed.status})`);

const createHash = await wallet.writeContract({
  address: factory,
  abi: factoryArt.abi,
  functionName: 'create',
  args: [agent, LIMITS, MAX_SLIPPAGE_BPS],
  value: parseEther('5'), // forwarded to the agent for gas
  gas: 4_000_000n,
});
const created = await client.waitForTransactionReceipt({ hash: createHash });
const event = created.logs
  .map((log) => {
    try {
      return decodeEventLog({ abi: factoryArt.abi, data: log.data, topics: log.topics });
    } catch {
      return null;
    }
  })
  .find((e) => e?.eventName === 'VaultCreated');
const vault = (event?.args as { vault: Address } | undefined)?.vault;
if (created.status !== 'success' || !vault) throw new Error(`create failed: ${created.status} ${createHash}`);
console.log(`GuardedVault ${vault}  (create tx ${createHash})`);

const depositHash = await wallet.sendTransaction({ to: vault, value: parseEther('20'), gas: 100_000n });
console.log(`deposit 20 HBAR: ${(await client.waitForTransactionReceipt({ hash: depositHash })).status}`);

await writeFile(
  new URL('deployment.testnet.json', VAULT_DIR),
  JSON.stringify({ factory, vault, owner: account.address, agent, limits: LIMITS.map(String), maxSlippageBps: MAX_SLIPPAGE_BPS, vaultAbi: 'out/GuardedVault.sol/GuardedVault.json' }, null, 2) + '\n',
);
console.log(`\nexport VAULT=${vault}\nhttps://hashscan.io/testnet/contract/${vault}`);
void vaultArt;
