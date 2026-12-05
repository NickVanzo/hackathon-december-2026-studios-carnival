import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { loadConfig } from '#src/config.ts';

const VALID_KEY = 'ab'.repeat(32);
const VALID_ENV = {
  MPC_MASTER_KEY: VALID_KEY,
  DASHBOARD_ORIGIN: 'http://localhost:5173',
};

describe('loadConfig', () => {
  it('applies defaults for optional variables', () => {
    const config = loadConfig({ ...VALID_ENV });

    expect(config.masterKey.length).toBe(32);
    expect(config.masterKey.toString('hex')).toBe(VALID_KEY);
    expect(config.port).toBe(3000);
    expect(config.dataDir.endsWith(`${path.sep}data`)).toBe(true);
    expect(path.isAbsolute(config.dataDir)).toBe(true);
    expect(config.dashboardOrigin).toBe('http://localhost:5173');
  });

  it('respects PORT and DATA_DIR', () => {
    const config = loadConfig({ ...VALID_ENV, PORT: '8080', DATA_DIR: '/tmp/x' });

    expect(config.port).toBe(8080);
    expect(config.dataDir).toBe('/tmp/x');
  });

  it('resolves a relative DATA_DIR to an absolute path', () => {
    const config = loadConfig({ ...VALID_ENV, DATA_DIR: 'relative/store' });

    expect(path.isAbsolute(config.dataDir)).toBe(true);
    expect(config.dataDir).toBe(path.resolve('relative/store'));
  });

  it('throws when MPC_MASTER_KEY is missing', () => {
    expect(() => loadConfig({ DASHBOARD_ORIGIN: 'http://localhost:5173' })).toThrow(
      /MPC_MASTER_KEY/,
    );
  });

  it('throws when MPC_MASTER_KEY has 63 hex characters', () => {
    expect(() => loadConfig({ ...VALID_ENV, MPC_MASTER_KEY: 'a'.repeat(63) })).toThrow(
      /MPC_MASTER_KEY/,
    );
  });

  it('throws when MPC_MASTER_KEY has 64 non-hex characters', () => {
    expect(() => loadConfig({ ...VALID_ENV, MPC_MASTER_KEY: 'z'.repeat(64) })).toThrow(
      /MPC_MASTER_KEY/,
    );
  });

  it('throws when DASHBOARD_ORIGIN is missing', () => {
    expect(() => loadConfig({ MPC_MASTER_KEY: VALID_KEY })).toThrow(/DASHBOARD_ORIGIN/);
  });

  it('throws when PORT is not a number', () => {
    expect(() => loadConfig({ ...VALID_ENV, PORT: 'abc' })).toThrow(/PORT/);
  });
});
