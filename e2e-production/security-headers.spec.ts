import { once } from 'node:events';
import { existsSync, readdirSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join, resolve } from 'node:path';
import { serve } from '@hono/node-server';
import { expect, test } from '@playwright/test';
import { createApp } from '../src/server/app.js';
import { createDatabase } from '../src/server/db/index.js';

const expectedHeaders = {
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'content-security-policy': "frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'self'",
  'referrer-policy': 'no-referrer'
} as const;
const controlMarker = 'PRODUCTION_SECURITY_CONTROL_FRAME_LOADED';

let appServer: Server | null = null;
let helperServer: Server | null = null;
let closeDatabase: (() => void) | null = null;
let appUrl = '';
let helperUrl = '';

function expectSecurityHeaders(headers: Record<string, string>) {
  for (const [name, value] of Object.entries(expectedHeaders)) {
    expect(headers[name], name).toBe(value);
  }
}

function escapeHtmlAttribute(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('"', '&quot;');
}

function helperHtml(target: string): string {
  return `<!doctype html><html><body><iframe id="app-frame" src="${escapeHtmlAttribute(target)}"></iframe><iframe id="control-frame" src="/control.html"></iframe></body></html>`;
}

async function listen(server: Server): Promise<number> {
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

async function closeServer(server: Server | null) {
  if (!server) return;
  await new Promise<void>((resolvePromise, rejectPromise) => {
    server.close((error) => error ? rejectPromise(error) : resolvePromise());
    (server as Server & { closeAllConnections?: () => void }).closeAllConnections?.();
  });
}

test.beforeAll(async () => {
  const clientRoot = resolve(process.cwd(), 'dist/client');
  if (!existsSync(join(clientRoot, 'index.html'))) {
    throw new Error('dist/client belum ada. Jalankan pnpm build sebelum tes production.');
  }

  const database = createDatabase(':memory:');
  closeDatabase = database.close;
  const app = createApp({ db: database.db, clientRoot });
  const setup = await app.request('/api/auth/setup', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ passphrase: 'passphrase-prod-security-fiktif' })
  });
  expect(setup.status).toBe(200);

  appServer = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 0 }) as Server;
  if (!appServer.listening) {
    await once(appServer, 'listening');
  }
  const appAddress = appServer.address() as AddressInfo | string | null;
  if (!appAddress || typeof appAddress === 'string') {
    throw new Error('Port server production tes tidak tersedia.');
  }
  appUrl = `http://127.0.0.1:${appAddress.port}`;

  helperServer = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    if (url.pathname === '/wrapper') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end(helperHtml(url.searchParams.get('target') ?? 'about:blank'));
      return;
    }
    if (url.pathname === '/control.html') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end(`<!doctype html><html><body>${controlMarker}</body></html>`);
      return;
    }
    response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    response.end('not found');
  });
  const helperPort = await listen(helperServer);
  helperUrl = `http://127.0.0.1:${helperPort}`;
});

test.afterAll(async () => {
  await closeServer(appServer);
  await closeServer(helperServer);
  closeDatabase?.();
});

test('server production mengirim header keamanan pada HTML, aset build, fallback, dan API', async ({ request }) => {
  const expectedStatusByPath = new Map([
    ['/', 200],
    ['/laporan', 200],
    ['/api/auth/session', 401]
  ]);
  for (const [path, expectedStatus] of expectedStatusByPath) {
    const response = await request.get(`${appUrl}${path}`);
    expect(response.status(), path).toBe(expectedStatus);
    expectSecurityHeaders(response.headers());
  }

  const assetName = readdirSync(join(process.cwd(), 'dist/client/assets')).find((name) => name.endsWith('.js'));
  expect(assetName, 'aset JavaScript hasil build').toBeTruthy();
  const asset = await request.get(`${appUrl}/assets/${assetName}`);
  expect(asset.status()).toBe(200);
  expectSecurityHeaders(asset.headers());
});

test('browser menolak iframe lintas origin ke app production dan positive control tetap dimuat', async ({ page }) => {
  const target = `${appUrl}/`;
  const appDocumentResponse = page.waitForResponse((response) => response.url() === target && response.request().isNavigationRequest());
  await page.goto(`${helperUrl}/wrapper?target=${encodeURIComponent(target)}`);
  expect((await appDocumentResponse).status()).toBe(200);

  const controlFrame = await page.locator('#control-frame').contentFrame();
  expect(controlFrame, 'iframe positive control').not.toBeNull();
  await expect(controlFrame!.getByText(controlMarker)).toBeVisible();

  const appFrame = await page.locator('#app-frame').contentFrame();
  expect(appFrame, 'iframe aplikasi').not.toBeNull();
  await expect(appFrame!.locator('#root')).toHaveCount(0);
});
