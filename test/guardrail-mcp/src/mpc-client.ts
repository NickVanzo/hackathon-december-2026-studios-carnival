/**
 * Agent side (party 1) of Nick's 2-of-3 DKLs23 signing protocol, over HTTP.
 *
 * TEMPORARY fallback. Nick's real client is `signTransaction` in mpc-server/src/client.ts
 * (feat/mpc-server, a8e30a0). signer.ts uses it whenever the `mpc-server` package is installed.
 * Delete this file once feat/mpc-server is merged and the dependency is added.
 *
 * Licence: @silencelaboratories/dkls-wasm-ll-node is Silence Laboratories Non-Commercial; ship its NOTICE.
 */
import dkls, { type Message } from '@silencelaboratories/dkls-wasm-ll-node';
import { hexToBytes, keccak256, serializeTransaction, type Hex, type TransactionSerializable } from 'viem';

import type { AgentCredentials } from './signer.ts';

const { SignSession, Keyshare, Message: MessageClass } = dkls;
const CHAIN_PATH = 'm';

type WireMessage = { from: number; to: number | null; payload: string };

/** The unsigned transaction as the signer expects it: amounts as decimal strings. */
export type TransactionJson = {
  type: 'eip1559';
  chainId: number;
  nonce: number;
  to: Hex;
  value: string;
  data?: Hex;
  gas: string;
  maxFeePerGas: string;
  maxPriorityFeePerGas: string;
};

export class SigningError extends Error {
  constructor(readonly status: number, readonly code: string, readonly body: unknown) {
    super(`MPC signer answered ${status} ${code}`);
    this.name = 'SigningError';
  }
}

export class DigestMismatchError extends Error {
  constructor() {
    super('MPC signer reported a different digest than the one computed locally');
    this.name = 'DigestMismatchError';
  }
}

const toWire = (m: Message): WireMessage => ({
  from: m.from_id,
  to: m.to_id ?? null,
  payload: Buffer.from(m.payload).toString('base64'),
});
const fromWire = (w: WireMessage): Message => new MessageClass(Buffer.from(w.payload, 'base64'), w.from, w.to ?? undefined);

function only(messages: Message[]): WireMessage {
  const [m] = messages;
  if (messages.length !== 1 || !m) throw new Error(`expected exactly one MPC message, got ${messages.length}`);
  return toWire(m);
}

function toSerializable(tx: TransactionJson): TransactionSerializable {
  return {
    type: 'eip1559',
    chainId: tx.chainId,
    nonce: tx.nonce,
    to: tx.to,
    value: BigInt(tx.value),
    data: tx.data,
    gas: BigInt(tx.gas),
    maxFeePerGas: BigInt(tx.maxFeePerGas),
    maxPriorityFeePerGas: BigInt(tx.maxPriorityFeePerGas),
  };
}

export async function signTransaction(args: {
  baseUrl: string;
  credentials: AgentCredentials;
  transaction: TransactionJson;
}): Promise<{ signature: { r: Hex; s: Hex; yParity: number }; serializedSignedTransaction: Hex }> {
  const { baseUrl, credentials, transaction } = args;
  const url = `${baseUrl.replace(/\/$/, '')}/wallets/${credentials.walletId}/sign-sessions`;
  const post = async <T>(path: string, body: object): Promise<T> => {
    const response = await fetch(url + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${credentials.apiKey}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    });
    const json = (await response.json().catch(() => ({}))) as { error?: string };
    if (!response.ok) throw new SigningError(response.status, json.error ?? 'unknown', json);
    return json as T;
  };

  const localDigest = keccak256(serializeTransaction(toSerializable(transaction)));
  const session = new SignSession(Keyshare.fromBytes(Buffer.from(credentials.keyshare, 'base64')), CHAIN_PATH);

  // 1. create: send the tx and our first message
  const created = await post<{ sessionId: string; digest: Hex; serverMsg1: WireMessage; serverMsg2: WireMessage }>('', {
    transaction,
    agentMsg1: toWire(session.createFirstMessage()),
  });
  if (created.digest.toLowerCase() !== localDigest.toLowerCase()) throw new DigestMismatchError();

  // 2. presign
  const agentMsg2 = only(session.handleMessages([fromWire(created.serverMsg1)]));
  const agentMsg3 = only(session.handleMessages([fromWire(created.serverMsg2)]));
  const presigned = await post<{ serverMsg3: WireMessage; serverMsg4: WireMessage }>(`/${created.sessionId}/presign`, {
    agentMsg2,
    agentMsg3,
  });

  // 3. finalize: the server combines and checks the signature recovers to the wallet
  session.handleMessages([fromWire(presigned.serverMsg3)]);
  const agentMsg4 = toWire(session.lastMessage(hexToBytes(localDigest)));
  return post(`/${created.sessionId}/finalize`, { agentMsg4 });
}
