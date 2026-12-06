import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { buildApp } from '#src/app.ts';

describe('GET /health', () => {
  it('answers 200 with a fixed body and no configuration details', async () => {
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'mpc-health-'));
    const app = await buildApp(
      {
        masterKey: randomBytes(32),
        port: 0,
        dataDir: path.join(tmpRoot, 'data'),
        dashboardOrigin: 'http://localhost:5173',
        hedera: null,
        ens: null,
      },
      { logger: false },
    );
    try {
      const response = await app.inject({ method: 'GET', url: '/health' });

      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({ status: 'ok' });
    } finally {
      await app.close();
      await rm(tmpRoot, { recursive: true, force: true });
    }
  });
});
