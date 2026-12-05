import { describeError } from "@/lib/errors";
import { isRecord } from "@/lib/guards";

declare global {
  namespace NodeJS {
    interface ProcessEnv {
      NEXT_PUBLIC_MPC_SERVER_URL?: string;
    }
  }
}

const DEFAULT_SERVER_URL = "http://localhost:3000";

export interface WalletSummary {
  readonly walletId: string;
  readonly address: string;
  readonly createdAt: string;
}

export interface CreateWalletRequest {
  readonly ownerAddress: string;
  readonly challenge: string;
  readonly signature: string;
  readonly userEncryptionPublicKey: string;
}

export interface CreatedWallet {
  readonly walletId: string;
  readonly address: string;
  readonly agentCredentials: Record<string, unknown>;
}

/** An HTTP error response from the MPC server, carrying its `error` code when it sent one. */
export class MpcApiError extends Error {
  readonly status: number;
  readonly code: string | null;

  constructor(message: string, status: number, code: string | null) {
    super(message);
    this.name = "MpcApiError";
    this.status = status;
    this.code = code;
  }
}

export function getServerUrl(): string {
  return process.env.NEXT_PUBLIC_MPC_SERVER_URL ?? DEFAULT_SERVER_URL;
}

export async function requestChallenge(ownerAddress: string): Promise<string> {
  const context = "POST /auth/challenge";
  const payload = await request("/auth/challenge", postJson({ ownerAddress }), context);
  return readString(payload, "challenge", context);
}

export async function createWallet(input: CreateWalletRequest): Promise<CreatedWallet> {
  const context = "POST /wallets";
  const payload = await request("/wallets", postJson(input), context);
  return {
    walletId: readString(payload, "walletId", context),
    address: readString(payload, "address", context),
    agentCredentials: readRecord(payload, "agentCredentials", context),
  };
}

export async function listWallets(owner: string): Promise<WalletSummary[]> {
  const context = "GET /wallets";
  const path = `/wallets?owner=${encodeURIComponent(owner)}`;
  const payload = await request(path, { method: "GET" }, context);
  const items = readField(payload, "wallets", context);
  if (!Array.isArray(items)) {
    throw new Error(`${context}: field "wallets" is not an array`);
  }
  const entries: unknown[] = items;
  return entries.map((entry) => parseWalletSummary(entry, context));
}

function parseWalletSummary(entry: unknown, context: string): WalletSummary {
  return {
    walletId: readString(entry, "walletId", context),
    address: readString(entry, "address", context),
    createdAt: readString(entry, "createdAt", context),
  };
}

function postJson(body: unknown): RequestInit {
  return {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  };
}

async function request(path: string, init: RequestInit, context: string): Promise<unknown> {
  const baseUrl = getServerUrl();
  let response: Response;
  try {
    response = await fetch(`${baseUrl}${path}`, init);
  } catch (err) {
    const reason = describeError(err);
    throw new Error(`${context}: could not reach the MPC server at ${baseUrl}: ${reason}`);
  }
  const payload = parseJson(await response.text());
  if (!response.ok) {
    const code = errorCode(payload);
    throw new MpcApiError(
      `${context} failed with HTTP ${response.status}: ${code ?? "no error code"}`,
      response.status,
      code,
    );
  }
  return payload;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function errorCode(payload: unknown): string | null {
  if (!isRecord(payload)) {
    return null;
  }
  const code = payload["error"];
  return typeof code === "string" ? code : null;
}

function readField(body: unknown, field: string, context: string): unknown {
  if (!isRecord(body)) {
    throw new Error(`${context}: expected a JSON object response`);
  }
  return body[field];
}

function readString(body: unknown, field: string, context: string): string {
  const value = readField(body, field, context);
  if (typeof value !== "string") {
    throw new Error(`${context}: field "${field}" is not a string`);
  }
  return value;
}

function readRecord(body: unknown, field: string, context: string): Record<string, unknown> {
  const value = readField(body, field, context);
  if (!isRecord(value)) {
    throw new Error(`${context}: field "${field}" is not an object`);
  }
  return value;
}
