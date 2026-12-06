import { readFile } from 'node:fs/promises';

import { signTransaction, submitDecision, type AgentCredentials, type DecisionJson } from 'mpc-server';
import type { Address, Hex } from 'viem';

import { config } from './config.ts';
import { client } from './trading/chain.ts';

export type { AgentCredentials };

export type SendResult =
  | { mode: 'dry-run'; why: string; unsignedTx: { to: Address; data: Hex; value: '0' } }
  | { mode: 'sent'; txHash: Hex; from: Address; status: 'success' | 'reverted'; gasUsed: string }
  /** Broadcast, but no receipt within the timeout: the trade may or may not have executed. */
  | { mode: 'pending'; txHash: Hex; from: Address };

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
 * Interface: docs/mpc-signer-integration.md.
 */
export async function sendToVault(data: Hex): Promise<SendResult> {
  const vault = config.vault;
  const missing = [!vault && 'VAULT', !config.signerUrl && 'SIGNER_URL', !config.credentialsPath && 'AGENT_SHARES'].filter(Boolean);
  if (!vault || missing.length > 0) {
    return {
      mode: 'dry-run',
      why: `not configured: ${missing.join(', ')}`,
      unsignedTx: { to: vault ?? '0x0000000000000000000000000000000000000000', data, value: '0' },
    };
  }
  const { txHash, from } = await sendViaMpc({ to: vault, data });
  // Wait for the receipt: a reverted tx must never be reported (or audited) as a swap,
  // and the next tx must not be built on a stale nonce.
  // Once the tx is broadcast it must be reported with its hash, whatever happens to the receipt.
  const receipt = await client.waitForTransactionReceipt({ hash: txHash, timeout: 60_000 }).catch(() => null);
  if (receipt === null) return { mode: 'pending', txHash, from };
  return { mode: 'sent', txHash, from, status: receipt.status, gasUsed: receipt.gasUsed.toString() };
}

/**
 * Builds an EIP-1559 tx for Hedera testnet, MPC-signs it (agent shard local + server shard at
 * SIGNER_URL) and broadcasts it. `value` is in weibars (1 HBAR = 10^18 on the JSON-RPC side).
 */
export async function sendViaMpc(args: { to: Address; data?: Hex; value?: bigint; gas?: bigint }): Promise<{ txHash: Hex; from: Address }> {
  if (!config.signerUrl || !config.credentialsPath) throw new Error('SIGNER_URL and AGENT_SHARES are required');
  const creds = await loadCredentials(config.credentialsPath);
  const transaction = await buildTransaction(creds.address, args);
  const { serializedSignedTransaction } = await signTransaction({ baseUrl: config.signerUrl, credentials: creds, transaction });
  const txHash = await client.sendRawTransaction({ serializedTransaction: serializedSignedTransaction });
  return { txHash, from: creds.address };
}

/**
 * Publishes a decision to the wallet's HCS decision log through the co-signer (`submitDecision`).
 * Never throws: an audit-log failure must not hide the trade result. Tries twice. Skipped when the signer isn't configured.
 */
export async function publishDecision(decision: DecisionJson): Promise<
  { topicId: string; sequence: number; hashscan: string } | { skipped: string } | { error: string }
> {
  if (!config.signerUrl || !config.credentialsPath) return { skipped: 'signer not configured' };
  let failure = 'unknown';
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const credentials = await loadCredentials(config.credentialsPath);
      const { topicId, sequence } = await submitDecision({ baseUrl: config.signerUrl, credentials, decision });
      return { topicId, sequence, hashscan: `https://hashscan.io/testnet/topic/${topicId}` };
    } catch (error) {
      const e = error as { status?: number; code?: string; message: string };
      failure = e.code ? `${e.status} ${e.code}` : e.message;
      // A rejected decision (4xx) will be rejected again; only a transport or server failure is retried.
      if (e.status !== undefined && e.status >= 400 && e.status < 500) break;
    }
  }
  return { error: failure };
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
