import { createServer, type Server } from 'node:http';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { closeServer, listen, startProductionAppServer, type ProductionAppServer } from './support/app-server.js';

const expectedHeaders = {
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'content-security-policy': "frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'self'",
  'referrer-policy': 'no-referrer'
} as const;
const controlMarker = 'PRODUCTION_SECURITY_CONTROL_FRAME_LOADED';

let productionServer: ProductionAppServer | null = null;
let helperServer: Server | null = null;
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

test.beforeAll(async () => {
  productionServer = await startProductionAppServer({ passphrase: 'passphrase-prod-security-fiktif' });
  appUrl = productionServer.appUrl;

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
  await productionServer?.close();
  await closeServer(helperServer);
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
