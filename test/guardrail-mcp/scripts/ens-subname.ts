/**
 * Creates (or updates) an ENS subname under carnival.eth on Sepolia and reads it back.
 *
 * A subname needs no registration: the parent's resolver serves any name below it, so writing
 * the first record is what creates it.
 *
 *   ENS_WRITER_KEY=0x… pnpm tsx scripts/ens-subname.ts demo.mcp.test.carnival.eth
 *   pnpm tsx scripts/ens-subname.ts demo.mcp.test.carnival.eth --read     (no key, no transaction)
 *
 * ENS_WRITER_KEY is the key of the address that holds write roles on the resolver. It is never printed.
 * This SENDS one Sepolia transaction unless --read is given.
 */
import { createPublicClient, createWalletClient, encodeFunctionData, http, parseAbi, toHex, type Address, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';
import { normalize, packetToBytes } from 'viem/ens';

const PARENT = 'carnival.eth';
const RPC = process.env.SEPOLIA_RPC ?? 'https://ethereum-sepolia-rpc.publicnode.com';
const TEXT_RECORDS: Record<string, string> = {
  'guardrail.extensions': 'news,trading',
  'guardrail.amber-size-pct': '25',
};

const resolverAbi = parseAbi([
  'function setText(bytes name, string key, string value)',
  'function setAddress(bytes name, uint256 coinType, bytes value)',
  'function multicall(bytes[] data) returns (bytes[])',
]);

const args = process.argv.slice(2);
const readOnly = args.includes('--read');
const rawName = args.find((a) => !a.startsWith('--'));
if (!rawName) throw new Error(`usage: ens-subname.ts <label>.${PARENT} [--read]`);
const name = normalize(rawName);
if (!name.endsWith(`.${PARENT}`)) throw new Error(`the name must end in .${PARENT}`);

const client = createPublicClient({ chain: sepolia, transport: http(RPC) });

async function read() {
  console.log(`\n${name}`);
  console.log('  address:', await client.getEnsAddress({ name }));
  for (const key of Object.keys(TEXT_RECORDS)) console.log(`  ${key}:`, await client.getEnsText({ name, key }));
}

async function write() {
  const raw = process.env.ENS_WRITER_KEY?.trim().replace(/^["']|["']$/g, '');
  if (!raw) throw new Error('set ENS_WRITER_KEY (or pass --read to only read)');
  // Accept the key with or without the 0x prefix. The value is never echoed, only its shape.
  const key = (raw.startsWith('0x') ? raw : `0x${raw}`) as Hex;
  if (!/^0x[0-9a-fA-F]{64}$/.test(key)) {
    throw new Error(`ENS_WRITER_KEY must be a 32-byte private key: 64 hex characters, got ${key.length - 2} characters${/^0x[0-9a-fA-F]{40}$/.test(key) ? ' (that is an address, not a private key)' : ''}`);
  }
  const account = privateKeyToAccount(key);
  const wallet = createWalletClient({ account, chain: sepolia, transport: http(RPC) });

  const resolver = (await client.getEnsResolver({ name: PARENT })) as Address;
  const dnsName = toHex(packetToBytes(name));
  console.log(`writer ${account.address}, resolver ${resolver}`);

  // One multicall transaction for all records. The writer is a delegated (EIP-7702) account, and
  // nodes accept only one pending transaction at a time from those, so separate sends collide.
  const calls = [
    // The address record makes the name resolve; here it points at the writer as a placeholder for the agent's address.
    encodeFunctionData({ abi: resolverAbi, functionName: 'setAddress', args: [dnsName, 60n, account.address] }),
    ...Object.entries(TEXT_RECORDS).map(([k, v]) => encodeFunctionData({ abi: resolverAbi, functionName: 'setText', args: [dnsName, k, v] })),
  ];
  // simulateContract reverts here, before any gas is spent, if the writer lacks the role.
  const { request } = await client.simulateContract({ account, address: resolver, abi: resolverAbi, functionName: 'multicall', args: [calls] });
  const hash = await wallet.writeContract(request);
  const receipt = await client.waitForTransactionReceipt({ hash });
  console.log(`  ${calls.length} records: ${receipt.status} https://sepolia.etherscan.io/tx/${hash}`);
  if (receipt.status !== 'success') throw new Error('the record write failed');
}

if (!readOnly) await write();
await read();
