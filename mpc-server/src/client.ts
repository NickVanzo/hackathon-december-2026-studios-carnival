import dkls, { type Message, type SignSession } from '@silencelaboratories/dkls-wasm-ll-node';
import { hexToBytes, isAddress, isAddressEqual, recoverAddress } from 'viem';
import type { Address, Hex, TransactionSerializable, TransactionSerialized } from 'viem';
import { z } from 'zod';

import { CHAIN_PATH } from '#src/constants.ts';
import { decisionSchema } from '#src/logging/decision.ts';
import { fromWire, toWire, wireMessageSchema, type WireMessage } from '#src/mpc/wire.ts';
import type { AgentCredentials } from '#src/routes/wallets.ts';
import {
  parseTransaction,
  serializeSigned,
  transactionDigest,
  type UnsignedTransactionJson,
} from '#src/transactions.ts';

const { Keyshare, SignSession: SigningSession } = dkls;

const CREDENTIAL_FIELDS = ['walletId', 'address', 'apiKey', 'keyshare'] as const;
const HEX32_PATTERN = /^0x[0-9a-fA-F]{64}$/;
const HEX_BYTES_PATTERN = /^0x(?:[0-9a-fA-F]{2})+$/;

export type SignTransactionParams = {
  /** Origin of the signer server, e.g. `https://signer.example:3000`. Must be http or https. */
  baseUrl: string;
  credentials: AgentCredentials;
  transaction: UnsignedTransactionJson;
  /** Replaces the global `fetch`; intended for tests. */
  fetch?: typeof fetch;
};

export type SignedTransaction = {
  signature: { r: Hex; s: Hex; yParity: 0 | 1 };
  serializedSignedTransaction: TransactionSerialized;
};

/** Thrown when a signing round fails. `status` is 0 for failures that happen on this side. */
export class SigningError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string) {
    super(`signing failed with status ${String(status)}: ${code}`);
    this.name = 'SigningError';
    this.status = status;
    this.code = code;
  }
}

/** Thrown when the server's digest differs from the digest of the transaction this side hashed. */
export class DigestMismatchError extends Error {
  constructor() {
    super('server digest differs from the locally computed digest; not signing');
    this.name = 'DigestMismatchError';
  }
}

type Transport = { baseUrl: URL; apiKey: string; fetch: typeof fetch };

type Round = {
  transport: Transport;
  session: SignSession;
  walletId: string;
  transaction: UnsignedTransactionJson;
  digest: Hex;
};

type Expected = {
  transaction: TransactionSerializable;
  digest: Hex;
  address: Address;
};

const hex32 = z.custom<Hex>((value) => typeof value === 'string' && HEX32_PATTERN.test(value));
const serializedHex = z.custom<TransactionSerialized>(
  (value) => typeof value === 'string' && HEX_BYTES_PATTERN.test(value),
);

const createResponse = z.object({
  sessionId: z.string().min(1),
  digest: hex32,
  serverMsg1: wireMessageSchema,
  serverMsg2: wireMessageSchema,
});

const presignResponse = z.object({
  serverMsg3: wireMessageSchema,
  serverMsg4: wireMessageSchema,
});

const finalizeResponse = z.object({
  signature: z.object({
    r: hex32,
    s: hex32,
    yParity: z.union([z.literal(0), z.literal(1)]),
  }),
  serializedSignedTransaction: serializedHex,
});

const errorResponse = z.object({ error: z.string() });

const decisionReceipt = z.object({
  topicId: z.string().min(1),
  sequence: z.number().int().nonnegative(),
});

/** A risk decision as accepted by `POST /wallets/:id/log`. */
export type DecisionJson = z.input<typeof decisionSchema>;

export type SubmitDecisionParams = {
  /** Origin of the signer server, e.g. `https://signer.example:3000`. Must be http or https. */
  baseUrl: string;
  credentials: AgentCredentials;
  decision: DecisionJson;
  /** Replaces the global `fetch`; intended for tests. */
  fetch?: typeof fetch;
};

/** Where a decision was published: the Hedera topic and the message's sequence number on it. */
export type DecisionReceipt = z.output<typeof decisionReceipt>;

/**
 * Signs a transaction with the wallet's agent shard, running party 1 of the DKLs23 protocol
 * against the signer server in three HTTP calls.
 *
 * The digest is computed locally before the first call. The signed result is checked against
 * the local digest and the wallet address before it is returned.
 *
 * @param params - Server origin, the agent credentials, and the unsigned transaction.
 * @returns The signature and the serialised signed transaction, ready to broadcast.
 * @throws {TypeError} When `baseUrl` is not an http or https URL, or `credentials` is incomplete.
 * @throws {ZodError} When `transaction` is not a valid unsigned transaction.
 * @throws {DigestMismatchError} When the server reports a different digest. No presign is sent.
 * @throws {SigningError} On a non-2xx response, a network failure, a malformed response, or a
 *   failed DKLs round.
 */
export async function signTransaction(params: SignTransactionParams): Promise<SignedTransaction> {
  assertCredentials(params.credentials);
  const transport = openTransport(params.baseUrl, params.credentials.apiKey, params.fetch);
  const transaction = parseTransaction(params.transaction);
  const digest = transactionDigest(transaction);
  const session = openSession(Buffer.from(params.credentials.keyshare, 'base64'));
  try {
    const signed = await runRounds({
      transport,
      session,
      walletId: params.credentials.walletId,
      transaction: params.transaction,
      digest,
    });
    await checkSigned(signed, { transaction, digest, address: params.credentials.address });
    return signed;
  } finally {
    guarded(() => {
      session.free();
    });
  }
}

/**
 * Publishes an agent's risk decision to the wallet's decision log. The server checks the API key,
 * builds the log envelope and publishes it to the Hedera topic.
 *
 * @param params - Server origin, the agent credentials, and the decision.
 * @returns The topic id and the sequence number the server reports for the message.
 * @throws {TypeError} When `baseUrl` is not an http or https URL, or `credentials` is incomplete.
 * @throws {SigningError} On a non-2xx response (`400 invalid_request`, `400 decision_too_large`,
 *   `401 unauthorized`, `404 not_found`, `429 rate_limited`, `502 log_failed`,
 *   `503 log_unavailable`), a network failure, or a malformed response.
 */
export async function submitDecision(params: SubmitDecisionParams): Promise<DecisionReceipt> {
  assertCredentials(params.credentials);
  const transport = openTransport(params.baseUrl, params.credentials.apiKey, params.fetch);
  const path = `/wallets/${encodeURIComponent(params.credentials.walletId)}/log`;
  return postJson(transport, path, { decision: params.decision }, decisionReceipt);
}

function openTransport(
  baseUrl: string,
  apiKey: string,
  fetchImpl: typeof fetch | undefined,
): Transport {
  return {
    baseUrl: parseBaseUrl(baseUrl),
    apiKey,
    fetch: fetchImpl ?? globalThis.fetch,
  };
}

async function runRounds(round: Round): Promise<SignedTransaction> {
  const { transport, session, walletId, digest } = round;
  const agentMsg1 = guarded(() => toWire(session.createFirstMessage()));
  const created = await postJson(
    transport,
    `/wallets/${encodeURIComponent(walletId)}/sign-sessions`,
    { transaction: round.transaction, agentMsg1 },
    createResponse,
  );
  if (created.digest.toLowerCase() !== digest.toLowerCase()) {
    throw new DigestMismatchError();
  }
  const { agentMsg2, agentMsg3 } = guarded(() => ({
    agentMsg2: onlyMessage(session.handleMessages([fromWire(created.serverMsg1)])),
    agentMsg3: onlyMessage(session.handleMessages([fromWire(created.serverMsg2)])),
  }));
  const presigned = await postJson(
    transport,
    `${sessionPath(walletId, created.sessionId)}/presign`,
    { agentMsg2, agentMsg3 },
    presignResponse,
  );
  const agentMsg4 = guarded(() => {
    session.handleMessages([fromWire(presigned.serverMsg3)]);
    return toWire(session.lastMessage(hexToBytes(digest)));
  });
  return postJson(
    transport,
    `${sessionPath(walletId, created.sessionId)}/finalize`,
    { agentMsg4 },
    finalizeResponse,
  );
}

function sessionPath(walletId: string, sessionId: string): string {
  return `/wallets/${encodeURIComponent(walletId)}/sign-sessions/${encodeURIComponent(sessionId)}`;
}

function openSession(keyshareBytes: Uint8Array): SignSession {
  return guarded(() => new SigningSession(Keyshare.fromBytes(keyshareBytes), CHAIN_PATH));
}

/**
 * Runs a DKLs call on this side. Any throw from the library becomes a `SigningError`, so no raw
 * library text reaches the caller.
 */
function guarded<T>(operation: () => T): T {
  try {
    return operation();
  } catch {
    throw new SigningError(0, 'protocol_error');
  }
}

function onlyMessage(messages: Message[]): WireMessage {
  const [message] = messages;
  if (messages.length !== 1 || message === undefined) {
    throw new Error(`expected exactly one message, got ${String(messages.length)}`);
  }
  return toWire(message);
}

/**
 * Checks that the server's signature is by the wallet, over the local digest, and that the
 * serialised transaction is the one that was requested.
 *
 * @throws {SigningError} With code `protocol_error` when either check fails.
 */
async function checkSigned(signed: SignedTransaction, expected: Expected): Promise<void> {
  const signer = await recoverSigner(expected.digest, signed.signature);
  if (signer === undefined || !isAddressEqual(signer, expected.address)) {
    throw new SigningError(0, 'protocol_error');
  }
  const serialized = serializeSigned(expected.transaction, signed.signature);
  if (signed.serializedSignedTransaction !== serialized) {
    throw new SigningError(0, 'protocol_error');
  }
}

async function recoverSigner(
  digest: Hex,
  signature: SignedTransaction['signature'],
): Promise<Address | undefined> {
  try {
    return await recoverAddress({ hash: digest, signature });
  } catch {
    return undefined;
  }
}

async function postJson<T>(
  transport: Transport,
  path: string,
  body: unknown,
  schema: z.ZodType<T>,
): Promise<T> {
  const response = await send(transport, path, body);
  if (!response.ok) {
    throw new SigningError(response.status, await errorCode(response));
  }
  const parsed = schema.safeParse(await readJson(response));
  if (!parsed.success) {
    throw new SigningError(0, 'protocol_error');
  }
  return parsed.data;
}

async function send(transport: Transport, path: string, body: unknown): Promise<Response> {
  try {
    return await transport.fetch(new URL(path, transport.baseUrl), {
      method: 'POST',
      headers: {
        authorization: `Bearer ${transport.apiKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
      redirect: 'error',
    });
  } catch {
    throw new SigningError(0, 'network_error');
  }
}

async function errorCode(response: Response): Promise<string> {
  const parsed = errorResponse.safeParse(await readJson(response));
  return parsed.success ? parsed.data.error : 'unknown';
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return undefined;
  }
}

function parseBaseUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new TypeError(`baseUrl must be an absolute URL, got "${raw}"`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new TypeError(`baseUrl must use http: or https:, got "${url.protocol}"`);
  }
  return url;
}

/**
 * Checks the credentials bundle before any request is sent. The bundle is loaded from a JSON
 * file, so its fields are checked at runtime, not just by type.
 *
 * @throws {TypeError} When a field is missing, not a string, or the address is malformed.
 */
function assertCredentials(credentials: AgentCredentials): void {
  if (typeof credentials !== 'object' || credentials === null) {
    throw new TypeError('credentials must be the agent credentials object from the wallet bundle');
  }
  const fields: Record<string, unknown> = credentials;
  for (const field of CREDENTIAL_FIELDS) {
    if (typeof fields[field] !== 'string') {
      throw new TypeError(`credentials.${field} must be a string; check the credentials file`);
    }
  }
  if (!isAddress(credentials.address)) {
    throw new TypeError('credentials.address must be a valid EVM address');
  }
}
