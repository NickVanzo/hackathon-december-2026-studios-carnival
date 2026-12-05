import path from 'node:path';

export type Config = {
  masterKey: Buffer;
  port: number;
  dataDir: string;
  dashboardOrigin: string;
};

const DEFAULT_PORT = 3000;
const DEFAULT_DATA_DIR = 'data';
const MASTER_KEY_PATTERN = /^[0-9a-fA-F]{64}$/;
const PORT_PATTERN = /^\d+$/;

/**
 * Reads server configuration from environment variables.
 *
 * @param env - Environment to read from, typically `process.env`.
 * @returns The validated configuration. `dataDir` is always absolute.
 * @throws {Error} When a required variable is missing or a variable is malformed.
 */
export function loadConfig(env: NodeJS.ProcessEnv): Config {
  return {
    masterKey: parseMasterKey(env['MPC_MASTER_KEY']),
    port: parsePort(env['PORT']),
    dataDir: path.resolve(env['DATA_DIR'] ?? DEFAULT_DATA_DIR),
    dashboardOrigin: requireDashboardOrigin(env['DASHBOARD_ORIGIN']),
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
