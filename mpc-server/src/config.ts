import path from 'node:path';

export type HederaNetwork = 'testnet' | 'mainnet';

export type HederaConfig = {
  operatorId: string;
  operatorKey: string;
  topicId: string;
  network: HederaNetwork;
};

export type Config = {
  masterKey: Buffer;
  port: number;
  dataDir: string;
  dashboardOrigin: string;
  hedera: HederaConfig | null;
};

const DEFAULT_PORT = 3000;
const DEFAULT_DATA_DIR = 'data';
const MASTER_KEY_PATTERN = /^[0-9a-fA-F]{64}$/;
const PORT_PATTERN = /^\d+$/;
const HEDERA_ID_PATTERN = /^\d+\.\d+\.\d+$/;
const HEDERA_VARIABLES = ['HEDERA_OPERATOR_ID', 'HEDERA_OPERATOR_KEY', 'HEDERA_TOPIC_ID'] as const;

/**
 * Reads server configuration from environment variables.
 *
 * @param env - Environment to read from, typically `process.env`.
 * @returns The validated configuration. `dataDir` is always absolute, and `hedera` is null when no
 *   Hedera variable is set.
 * @throws {Error} When a required variable is missing or a variable is malformed. Hedera variables
 *   are all-or-nothing, and error messages name variables but never their values.
 */
export function loadConfig(env: NodeJS.ProcessEnv): Config {
  return {
    masterKey: parseMasterKey(env['MPC_MASTER_KEY']),
    port: parsePort(env['PORT']),
    dataDir: path.resolve(env['DATA_DIR'] ?? DEFAULT_DATA_DIR),
    dashboardOrigin: requireDashboardOrigin(env['DASHBOARD_ORIGIN']),
    hedera: parseHedera(env),
  };
}

function parseMasterKey(raw: string | undefined): Buffer {
  if (raw === undefined || !MASTER_KEY_PATTERN.test(raw)) {
    throw new Error(
      'MPC_MASTER_KEY must be set to 64 hex characters (32 bytes), e.g. `openssl rand -hex 32`',
    );
  }
  return Buffer.from(raw, 'hex');
}

function parsePort(raw: string | undefined): number {
  if (raw === undefined) {
    return DEFAULT_PORT;
  }
  const port = Number(raw);
  if (!PORT_PATTERN.test(raw) || port < 1 || port > 65_535) {
    throw new Error(`PORT must be an integer between 1 and 65535, got "${raw}"`);
  }
  return port;
}

function requireDashboardOrigin(raw: string | undefined): string {
  if (raw === undefined || raw.trim() === '') {
    throw new Error(
      'DASHBOARD_ORIGIN must be set to the dashboard origin, e.g. http://localhost:5173',
    );
  }
  return raw;
}

function parseHedera(env: NodeJS.ProcessEnv): HederaConfig | null {
  const missing = HEDERA_VARIABLES.filter((name) => (env[name] ?? '') === '');
  if (missing.length === HEDERA_VARIABLES.length) {
    return null;
  }
  if (missing.length > 0) {
    throw new Error(
      `Hedera decision logging needs ${HEDERA_VARIABLES.join(', ')} set together; ` +
        `missing: ${missing.join(', ')}`,
    );
  }
  return {
    operatorId: requireHederaId(env['HEDERA_OPERATOR_ID'], 'HEDERA_OPERATOR_ID'),
    operatorKey: requireValue(env['HEDERA_OPERATOR_KEY'], 'HEDERA_OPERATOR_KEY'),
    topicId: requireHederaId(env['HEDERA_TOPIC_ID'], 'HEDERA_TOPIC_ID'),
    network: parseHederaNetwork(env['HEDERA_NETWORK']),
  };
}

function requireValue(raw: string | undefined, name: string): string {
  if (raw === undefined || raw === '') {
    throw new Error(`${name} must be set`);
  }
  return raw;
}

function requireHederaId(raw: string | undefined, name: string): string {
  if (raw === undefined || !HEDERA_ID_PATTERN.test(raw)) {
    throw new Error(`${name} must be an account or topic id of the form 0.0.12345`);
  }
  return raw;
}

/**
 * Parses the Hedera network name, defaulting to testnet.
 *
 * @param raw - The value of `HEDERA_NETWORK`, or undefined when it is not set.
 * @returns The network the server publishes to.
 * @throws {Error} When the value is neither `testnet` nor `mainnet`.
 */
export function parseHederaNetwork(raw: string | undefined): HederaNetwork {
  if (raw === undefined || raw === 'testnet') {
    return 'testnet';
  }
  if (raw === 'mainnet') {
    return 'mainnet';
  }
  throw new Error('HEDERA_NETWORK must be "testnet" or "mainnet"');
}
