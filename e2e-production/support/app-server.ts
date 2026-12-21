import { once } from 'node:events';
import { existsSync } from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join, resolve } from 'node:path';
import { serve } from '@hono/node-server';
import { expect } from '@playwright/test';
import { createApp } from '../../src/server/app.js';
import { createDatabase } from '../../src/server/db/index.js';

export type ProductionAppServer = {
  appUrl: string;
  passphrase: string;
  close: () => Promise<void>;
};

export async function listen(server: Server): Promise<number> {
  await new Promise<void>((resolvePromise, rejectPromise) => {
    server.once('error', rejectPromise);
    server.listen(0, '127.0.0.1', () => resolvePromise());
  });
  const address = server.address() as AddressInfo | string | null;
  if (!address || typeof address === 'string') {
    throw new Error('Port server tes tidak tersedia.');
  }
  return address.port;
}

export async function closeServer(server: Server | null) {
  if (!server) return;
  await new Promise<void>((resolvePromise, rejectPromise) => {
    server.close((error) => error ? rejectPromise(error) : resolvePromise());
    (server as Server & { closeAllConnections?: () => void }).closeAllConnections?.();
  });
}

export async function startProductionAppServer({ passphrase = 'passphrase-production-fiktif' }: { passphrase?: string } = {}): Promise<ProductionAppServer> {
  const clientRoot = resolve(process.cwd(), 'dist/client');
  if (!existsSync(join(clientRoot, 'index.html'))) {
    throw new Error('dist/client belum ada. Jalankan pnpm build sebelum tes production.');
  }

  const database = createDatabase(':memory:');
  let server: Server | null = null;
  try {
    const app = createApp({ db: database.db, clientRoot });
    const setup = await app.request('/api/auth/setup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ passphrase })
    });
    expect(setup.status).toBe(200);

    server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 0 }) as Server;
    if (!server.listening) {
      await once(server, 'listening');
    }
    const address = server.address() as AddressInfo | string | null;
    if (!address || typeof address === 'string') {
      throw new Error('Port server production tes tidak tersedia.');
    }

    return {
      appUrl: `http://127.0.0.1:${address.port}`,
      passphrase,
      close: async () => {
        await closeServer(server);
        database.close();
      }
    };
  } catch (error) {
    await closeServer(server);
    database.close();
    throw error;
  }
}
