import { readFile } from 'node:fs/promises';

import type { Address, Hex } from 'viem';

import { config } from './config.ts';
import { client } from './trading/chain.ts';

export type AgentCredentials = { walletId: string; address: Address; apiKey: string; keyshare: string };

export type SendResult =
  | { mode: 'dry-run'; why: string; unsignedTx: { to: Address; data: Hex; value: '0' } }
  | { mode: 'sent'; txHash: Hex; from: Address };

let credentials: Promise<AgentCredentials> | undefined;

function loadCredentials(path: string): Promise<AgentCredentials> {
  credentials ??= readFile(path, 'utf8').then((raw) => JSON.parse(raw) as AgentCredentials);
  return credentials;
}

/** The agent's EVM address, if credentials are configured. */
export async function agentAddress(): Promise<Address | null> {
  return config.credentialsPath ? (await loadCredentials(config.credentialsPath)).address : null;
}

/**
 * Signs `vault.<data>` with the 2-of-3 MPC wallet (agent shard local, server shard at SIGNER_URL)
 * and broadcasts it. Falls back to dry-run when the signer or vault isn't configured.
 * Interface: docs/mpc-signer-integration.md on feat/mpc-server.
 */
export async function sendToVault(data: Hex): Promise<SendResult> {
  const vault = config.vault;
  const missing = [!vault && 'VAULT', !config.signerUrl && 'SIGNER_URL', !config.credentialsPath && 'AGENT_CREDENTIALS'].filter(Boolean);
  if (!vault || missing.length > 0) {
    return {
      mode: 'dry-run',
      why: `not configured: ${missing.join(', ')}`,
      unsignedTx: { to: vault ?? '0x0000000000000000000000000000000000000000', data, value: '0' },
    };
  }
  const { txHash, from } = await sendViaMpc({ to: vault, data });
  return { mode: 'sent', txHash, from };
}

/**
 * Builds an EIP-1559 tx for Hedera testnet, MPC-signs it (agent shard local + server shard at
 * SIGNER_URL) and broadcasts it. `value` is in weibars (1 HBAR = 10^18 on the JSON-RPC side).
 */
export async function sendViaMpc(args: { to: Address; data?: Hex; value?: bigint; gas?: bigint }): Promise<{ txHash: Hex; from: Address }> {
  if (!config.signerUrl || !config.credentialsPath) throw new Error('SIGNER_URL and AGENT_CREDENTIALS are required');
  const creds = await loadCredentials(config.credentialsPath);
  const transaction = await buildTransaction(creds.address, args);
  const signTransaction = await mpcSigner();
  const { serializedSignedTransaction } = await signTransaction({ baseUrl: config.signerUrl, credentials: creds, transaction });
  const txHash = await client.sendRawTransaction({ serializedTransaction: serializedSignedTransaction });
  return { txHash, from: creds.address };
}

type SignFn = (params: {
  baseUrl: string;
  credentials: AgentCredentials;
  transaction: Awaited<ReturnType<typeof buildTransaction>>;
}) => Promise<{ serializedSignedTransaction: Hex }>;

let signer: Promise<SignFn> | undefined;

/**
 * Nick's agent-side client: `signTransaction` from the `mpc-server` package (feat/mpc-server).
 * Until that package is installed here (after the merge: "mpc-server": "file:../../mpc-server"),
 * falls back to src/mpc-client.ts, a temporary copy of the same protocol. Delete it after the merge.
 */
export function mpcSigner(): Promise<SignFn> {
  signer ??= (async () => {
    const pkg = 'mpc-server';
    try {
      const mod = (await import(pkg)) as { signTransaction: SignFn };
      console.error('guardrail: signing with mpc-server signTransaction (Nick)');
      return mod.signTransaction;
    } catch {
      console.error('guardrail: mpc-server package not installed, using the temporary src/mpc-client.ts');
      return (await import('./mpc-client.ts')).signTransaction as SignFn;
    }
  })();
  return signer;
}

/** Fills nonce, gas and fees from Hashio. Fees: Hedera's gas price + 10% headroom, no tip. */
export async function buildTransaction(from: Address, args: { to: Address; data?: Hex; value?: bigint; gas?: bigint }) {
  const value = args.value ?? 0n;
  const [nonce, gasPrice] = await Promise.all([client.getTransactionCount({ address: from }), client.getGasPrice()]);
  const gas =
    args.gas ??
    (await client.estimateGas({ account: from, to: args.to, data: args.data, value }).then((g) => (g * 12n) / 10n).catch(() => 800_000n));
  return {
    type: 'eip1559',
    chainId: config.chainId,
    nonce,
    to: args.to,
    value: value.toString(),
    ...(args.data ? { data: args.data } : {}),
    gas: gas.toString(),
    maxFeePerGas: ((gasPrice * 11n) / 10n).toString(),
    maxPriorityFeePerGas: '0',
  } as const;
}
