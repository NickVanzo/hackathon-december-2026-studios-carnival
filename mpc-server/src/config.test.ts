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

describe('loadConfig Hedera settings', () => {
  const HEDERA_ENV = {
    HEDERA_OPERATOR_ID: '0.0.12345',
    HEDERA_OPERATOR_KEY: `302e${'ab'.repeat(40)}`,
    HEDERA_TOPIC_ID: '0.0.67890',
  };

  it('is null when no Hedera variable is set', () => {
    expect(loadConfig({ ...VALID_ENV }).hedera).toBeNull();
  });

  it('reads all three variables and defaults the network to testnet', () => {
    const config = loadConfig({ ...VALID_ENV, ...HEDERA_ENV });

    expect(config.hedera).toEqual({
      operatorId: '0.0.12345',
      operatorKey: HEDERA_ENV.HEDERA_OPERATOR_KEY,
      topicId: '0.0.67890',
      network: 'testnet',
    });
  });

  it('accepts HEDERA_NETWORK=mainnet', () => {
    const config = loadConfig({ ...VALID_ENV, ...HEDERA_ENV, HEDERA_NETWORK: 'mainnet' });

    expect(config.hedera?.network).toBe('mainnet');
  });

  it('names the missing variables without echoing any value', () => {
    const partial = { ...VALID_ENV, HEDERA_OPERATOR_ID: '0.0.12345' };

    expect(() => loadConfig(partial)).toThrow(/HEDERA_OPERATOR_KEY/);
    expect(() => loadConfig(partial)).toThrow(/HEDERA_TOPIC_ID/);
    expect(() => loadConfig(partial)).not.toThrow(/0\.0\.12345/);
  });

  it('throws when an ID is not of the form shard.realm.num', () => {
    expect(() => loadConfig({ ...VALID_ENV, ...HEDERA_ENV, HEDERA_OPERATOR_ID: '12345' })).toThrow(
      /HEDERA_OPERATOR_ID/,
    );
  });

  it('throws when HEDERA_NETWORK is not testnet or mainnet', () => {
    expect(() => loadConfig({ ...VALID_ENV, ...HEDERA_ENV, HEDERA_NETWORK: 'previewnet' })).toThrow(
      /HEDERA_NETWORK/,
    );
  });
});

describe('loadConfig ENS settings', () => {
  const WRITER_KEY = 'cd'.repeat(32);
  const ENS_ENV = { ENS_WRITER_KEY: WRITER_KEY, SIGNER_PUBLIC_URL: 'https://signer.example/' };

  it('is null when ENS_WRITER_KEY is not set', () => {
    expect(loadConfig({ ...VALID_ENV }).ens).toBeNull();
  });

  it('reads the key with or without 0x and applies the defaults', () => {
    const config = loadConfig({ ...VALID_ENV, ...ENS_ENV });

    expect(config.ens).toEqual({
      writerKey: `0x${WRITER_KEY}`,
      rpcUrl: 'https://ethereum-sepolia-rpc.publicnode.com',
      parent: 'carnival.eth',
      hederaRpcUrl: 'https://testnet.hashio.io/api',
      signerUrl: 'https://signer.example',
    });
    expect(
      loadConfig({ ...VALID_ENV, ...ENS_ENV, ENS_WRITER_KEY: `0x${WRITER_KEY}` }).ens?.writerKey,
    ).toBe(`0x${WRITER_KEY}`);
  });

  it('respects ENS_RPC, ENS_PARENT and HEDERA_RPC', () => {
    const config = loadConfig({
      ...VALID_ENV,
      ...ENS_ENV,
      ENS_RPC: 'http://localhost:8545',
      ENS_PARENT: 'Example.ETH',
      HEDERA_RPC: 'https://hedera.example/api',
    });

    expect(config.ens?.rpcUrl).toBe('http://localhost:8545');
    expect(config.ens?.parent).toBe('example.eth');
    expect(config.ens?.hederaRpcUrl).toBe('https://hedera.example/api');
  });

  it('rejects a malformed key without echoing it', () => {
    const env = { ...VALID_ENV, ...ENS_ENV, ENS_WRITER_KEY: 'deadbeef' };

    expect(() => loadConfig(env)).toThrow(/ENS_WRITER_KEY/);
    expect(() => loadConfig(env)).not.toThrow(/deadbeef/);
  });

  it('needs an https SIGNER_PUBLIC_URL with the key', () => {
    expect(() => loadConfig({ ...VALID_ENV, ENS_WRITER_KEY: WRITER_KEY })).toThrow(
      /SIGNER_PUBLIC_URL/,
    );
    expect(() =>
      loadConfig({ ...VALID_ENV, ...ENS_ENV, SIGNER_PUBLIC_URL: 'http://signer.example' }),
    ).toThrow(/SIGNER_PUBLIC_URL/);
  });

  it('rejects an ENS_PARENT that is not a name', () => {
    expect(() => loadConfig({ ...VALID_ENV, ...ENS_ENV, ENS_PARENT: 'eth' })).toThrow(/ENS_PARENT/);
  });
});
