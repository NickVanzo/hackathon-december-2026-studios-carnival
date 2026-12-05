import type { FastifyInstance } from 'fastify';
import type { Hex, TransactionSerializable } from 'viem';
import { ZodError, z } from 'zod';

import { apiKeyMatches } from '#src/auth/api-key.ts';
import { AGENT_PARTY, SERVER_PARTY } from '#src/constants.ts';
import { assembleSignature, SignatureMismatchError } from '#src/mpc/signature.ts';
import { wireMessageSchema, type WireMessage } from '#src/mpc/wire.ts';
import { evaluatePolicies } from '#src/policies.ts';
import { ProtocolError, type DklsRunner } from '#src/signing/dkls-runner.ts';
import { SignSessionStore, type SessionState } from '#src/signing/sessions.ts';
import { parseTransaction, serializeSigned, transactionDigest } from '#src/transactions.ts';
import { WalletNotFoundError, type WalletRecord, type WalletStore } from '#src/wallets/store.ts';

export type SignRouteDeps = {
  store: WalletStore;
  sessions: SignSessionStore;
  runner: DklsRunner;
};

type WalletParams = { id: string };
type SessionParams = { id: string; sessionId: string };

/** A route's answer: an HTTP status and a JSON body. */
type Outcome = { status: number; body: unknown };

type OpenedSession = { session: Uint8Array; serverMsg1: WireMessage; serverMsg2: WireMessage };
type AdvancedSession = { session: Uint8Array; serverMsg3: WireMessage; serverMsg4: WireMessage };
type Scalars = { r: Uint8Array; s: Uint8Array };

/** Stops a route with an error response. The message is a snake_case code, never library text. */
class SignFailure extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string) {
    super(code);
    this.name = 'SignFailure';
    this.status = status;
    this.code = code;
  }
}

const createBody = z.strictObject({
  transaction: z.unknown(),
  agentMsg1: wireMessageSchema,
});

const presignBody = z.strictObject({
  agentMsg2: wireMessageSchema,
  agentMsg3: wireMessageSchema,
});

const finalizeBody = z.strictObject({
  agentMsg4: wireMessageSchema,
});

/**
 * Registers the two-party signing routes. The agent (party 1) drives three calls per signature:
 * create, presign and finalize.
 *
 * @param app - The Fastify instance to register routes on.
 * @param deps - The wallet store, the session store and the DKLs runner.
 */
export async function signRoutes(app: FastifyInstance, deps: SignRouteDeps): Promise<void> {
  app.post<{ Params: WalletParams }>('/wallets/:id/sign-sessions', async (request, reply) => {
    const outcome = await respond(() =>
      createSession(deps, request.params.id, request.headers.authorization, request.body),
    );
    return reply.code(outcome.status).send(outcome.body);
  });

  app.post<{ Params: SessionParams }>(
    '/wallets/:id/sign-sessions/:sessionId/presign',
    async (request, reply) => {
      const { id, sessionId } = request.params;
      const outcome = await respond(() =>
        presign(deps, id, sessionId, request.headers.authorization, request.body),
      );
      return reply.code(outcome.status).send(outcome.body);
    },
  );

  app.post<{ Params: SessionParams }>(
    '/wallets/:id/sign-sessions/:sessionId/finalize',
    async (request, reply) => {
      const { id, sessionId } = request.params;
      const outcome = await respond(() =>
        finalize(deps, id, sessionId, request.headers.authorization, request.body),
      );
      return reply.code(outcome.status).send(outcome.body);
    },
  );
}

async function respond(work: () => Promise<Outcome>): Promise<Outcome> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof SignFailure) {
      return { status: error.status, body: { error: error.code } };
    }
    if (error instanceof ProtocolError) {
      return { status: 400, body: { error: 'protocol_error' } };
    }
    throw error;
  }
}

async function createSession(
  deps: SignRouteDeps,
  walletId: string,
  authorization: string | undefined,
  body: unknown,
): Promise<Outcome> {
  const wallet = await authenticate(deps.store, walletId, authorization);
  const parsed = createBody.safeParse(body);
  if (!parsed.success) {
    throw new SignFailure(400, 'invalid_request');
  }
  const tx = parseRequestTransaction(parsed.data.transaction);
  requireAgentMessage(parsed.data.agentMsg1, null);
  const decision = evaluatePolicies(wallet, tx);
  if (!decision.allowed) {
    return {
      status: 403,
      body: { error: 'policy_denied', rule: decision.rule, reason: decision.reason },
    };
  }
  if (!deps.sessions.canCreate(wallet.id)) {
    return { status: 429, body: { error: 'too_many_sessions' } };
  }
  const digest = transactionDigest(tx);
  const share = await loadServerShare(deps.store, wallet.id);
  const opened = await deps.runner.run<OpenedSession>('start', {
    share,
    agentMsg1: parsed.data.agentMsg1,
  });
  const sessionId = deps.sessions.create({
    walletId: wallet.id,
    address: wallet.address,
    digest,
    transaction: tx,
    stage: 'awaiting_presign',
    session: opened.session,
  });
  if (sessionId === null) {
    return { status: 429, body: { error: 'too_many_sessions' } };
  }
  return {
    status: 200,
    body: { sessionId, digest, serverMsg1: opened.serverMsg1, serverMsg2: opened.serverMsg2 },
  };
}

async function presign(
  deps: SignRouteDeps,
  walletId: string,
  sessionId: string,
  authorization: string | undefined,
  body: unknown,
): Promise<Outcome> {
  await authenticate(deps.store, walletId, authorization);
  const parsed = presignBody.safeParse(body);
  if (!parsed.success) {
    throw new SignFailure(400, 'invalid_request');
  }
  const state = takeSession(deps.sessions, sessionId, walletId, 'awaiting_presign');
  requireAgentMessage(parsed.data.agentMsg2, SERVER_PARTY);
  requireAgentMessage(parsed.data.agentMsg3, SERVER_PARTY);
  const advanced = await deps.runner.run<AdvancedSession>('presign', {
    session: state.session,
    agentMsg2: parsed.data.agentMsg2,
    agentMsg3: parsed.data.agentMsg3,
    digest: state.digest,
  });
  deps.sessions.put(sessionId, { ...state, stage: 'awaiting_finalize', session: advanced.session });
  return {
    status: 200,
    body: { serverMsg3: advanced.serverMsg3, serverMsg4: advanced.serverMsg4 },
  };
}

async function finalize(
  deps: SignRouteDeps,
  walletId: string,
  sessionId: string,
  authorization: string | undefined,
  body: unknown,
): Promise<Outcome> {
  await authenticate(deps.store, walletId, authorization);
  const parsed = finalizeBody.safeParse(body);
  if (!parsed.success) {
    throw new SignFailure(400, 'invalid_request');
  }
  const state = takeSession(deps.sessions, sessionId, walletId, 'awaiting_finalize');
  requireAgentMessage(parsed.data.agentMsg4, null);
  const { r, s } = await deps.runner.run<Scalars>('finalize', {
    session: state.session,
    agentMsg4: parsed.data.agentMsg4,
  });
  const signature = await recoverSignature(r, s, state);
  return {
    status: 200,
    body: {
      signature,
      serializedSignedTransaction: serializeSigned(state.transaction, signature),
    },
  };
}

/**
 * Loads the wallet and checks the bearer API key. Runs before any session is touched.
 *
 * @throws {SignFailure} 404 `not_found` for an unknown wallet, 401 `unauthorized` for a missing
 *   or wrong key.
 */
async function authenticate(
  store: WalletStore,
  walletId: string,
  authorization: string | undefined,
): Promise<WalletRecord> {
  const wallet = await store.get(walletId);
  if (wallet === null) {
    throw new SignFailure(404, 'not_found');
  }
  const key = bearerKey(authorization);
  if (key === undefined || !apiKeyMatches(key, wallet.apiKeyHash)) {
    throw new SignFailure(401, 'unauthorized');
  }
  return wallet;
}

function bearerKey(header: string | undefined): string | undefined {
  return /^Bearer (.+)$/.exec(header ?? '')?.[1];
}

/**
 * Removes the session from the store and checks that it is at the expected stage. Once taken,
 * the session is gone unless the caller puts it back, so every failure below destroys it.
 *
 * @throws {SignFailure} 404 `session_not_found` when the session is unknown, expired, consumed,
 *   bound to another wallet, or at a different stage.
 */
function takeSession(
  sessions: SignSessionStore,
  sessionId: string,
  walletId: string,
  stage: SessionState['stage'],
): SessionState {
  const state = sessions.take(sessionId, walletId);
  if (state === null || state.stage !== stage) {
    throw new SignFailure(404, 'session_not_found');
  }
  return state;
}

function parseRequestTransaction(raw: unknown): TransactionSerializable {
  try {
    return parseTransaction(raw);
  } catch (error) {
    if (error instanceof ZodError) {
      throw new SignFailure(400, 'invalid_request');
    }
    throw error;
  }
}

/**
 * Checks that an agent message comes from party 1 and is addressed as the round requires.
 *
 * @param message - A validated wire message from the agent.
 * @param to - The required recipient: `null` for broadcast, or the server's party id.
 * @throws {SignFailure} 400 `protocol_error` when the sender or recipient is wrong.
 */
function requireAgentMessage(message: WireMessage, to: number | null): void {
  if (message.from !== AGENT_PARTY || message.to !== to) {
    throw new SignFailure(400, 'protocol_error');
  }
}

async function loadServerShare(store: WalletStore, walletId: string): Promise<Uint8Array> {
  try {
    return await store.loadServerShare(walletId);
  } catch (error) {
    if (error instanceof WalletNotFoundError) {
      throw new SignFailure(404, 'not_found');
    }
    throw error;
  }
}

/**
 * Attaches the recovery id and checks the server's own recovery, which is the authority on
 * whether the signature belongs to this wallet.
 */
async function recoverSignature(
  r: Uint8Array,
  s: Uint8Array,
  state: SessionState,
): Promise<{ r: Hex; s: Hex; yParity: 0 | 1 }> {
  try {
    return await assembleSignature(r, s, state.digest, state.address);
  } catch (error) {
    if (error instanceof SignatureMismatchError) {
      throw new SignFailure(422, 'signature_mismatch');
    }
    throw error;
  }
}
