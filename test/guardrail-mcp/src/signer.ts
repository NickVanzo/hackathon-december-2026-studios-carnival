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
  const creds = await loadCredentials(config.credentialsPath!);
  const req = await client.prepareTransactionRequest({
    account: creds.address,
    to: vault,
    data,
    value: 0n,
    type: 'eip1559',
  });
  const transaction = {
    type: 'eip1559',
    chainId: config.chainId,
    nonce: req.nonce,
    to: vault,
    data,
    value: '0',
    gas: req.gas.toString(),
    maxFeePerGas: req.maxFeePerGas.toString(),
    maxPriorityFeePerGas: req.maxPriorityFeePerGas.toString(),
  } as const;

  // `mpc-server` exports signTransaction once Nick's signing slice lands; until then this throws clearly.
  const moduleName = 'mpc-server';
  let signTransaction: (args: unknown) => Promise<{ serializedSignedTransaction: Hex }>;
  try {
    ({ signTransaction } = await import(moduleName));
  } catch {
    throw new Error('MPC signing is not available yet: the mpc-server package (signTransaction) is not installed');
  }
  const { serializedSignedTransaction } = await signTransaction({ baseUrl: config.signerUrl, credentials: creds, transaction });
  const txHash = await client.sendRawTransaction({ serializedTransaction: serializedSignedTransaction });
  return { mode: 'sent', txHash, from: creds.address };
}
