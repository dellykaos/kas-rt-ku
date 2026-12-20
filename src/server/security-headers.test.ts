import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { createDatabase } from './db/index.js';
import { cashTransactions, reportAssets, users } from './db/schema.js';

const passphrase = 'passphrase-header-fiktif';
const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const htmlMarker = 'SECURITY_HEADERS_HTML_FIXTURE';
const jsMarker = 'SECURITY_HEADERS_JS_FIXTURE';
const expectedHeaders = {
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'content-security-policy': "frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'self'",
  'referrer-policy': 'no-referrer'
} as const;

function expectSecurityHeaders(response: Response) {
  for (const [name, value] of Object.entries(expectedHeaders)) {
    expect(response.headers.get(name), name).toBe(value);
  }
}

function cookieFrom(response: Response): string {
  return (response.headers.get('set-cookie') ?? '').split(';')[0];
}

describe('header keamanan createApp', () => {
  let clientRoot = '';

  beforeAll(() => {
    clientRoot = mkdtempSync(join(tmpdir(), 'kasrt-security-client-'));
    mkdirSync(join(clientRoot, 'assets'), { recursive: true });
    writeFileSync(join(clientRoot, 'index.html'), `<!doctype html><title>${htmlMarker}</title><div id="root"></div>`);
    writeFileSync(join(clientRoot, 'assets', 'security-fixture.js'), `console.log("${jsMarker}");`);
  });

  afterAll(() => {
    rmSync(clientRoot, { recursive: true, force: true });
  });

  function makeApp() {
    const database = createDatabase(':memory:');
    return {
      app: createApp({
        db: database.db,
        clientRoot,
        now: () => new Date('2026-12-20T00:00:00.000Z')
      }),
      ...database
    };
  }

  async function setupUser(app: ReturnType<typeof createApp>): Promise<string> {
    const response = await app.request('/api/auth/setup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ passphrase })
    });
    expect(response.status).toBe(200);
    return cookieFrom(response);
  }

  async function login(app: ReturnType<typeof createApp>, username = 'bendahara'): Promise<string> {
    const response = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username, passphrase })
    });
    expect(response.status).toBe(200);
    return cookieFrom(response);
  }

  async function insertViewerWithLogin(db: ReturnType<typeof createDatabase>['db'], app: ReturnType<typeof createApp>): Promise<string> {
    const owner = db.select().from(users).get();
    if (!owner) throw new Error('user fixture belum ada');
    db.insert(users).values({
      username: 'viewer-header',
      passphraseHash: owner.passphraseHash,
      displayName: 'Viewer Header Fiktif',
      role: 'viewer',
      isActive: true,
      authVersion: 1,
      createdAt: '2026-12-20T00:00:00.000Z'
    }).run();
    return login(app, 'viewer-header');
  }

  it('menambahkan keempat header pada index, aset statis, fallback SPA, dan HEAD /', async () => {
    const { app, close } = makeApp();
    try {
      const index = await app.request('/');
      expect(index.status).toBe(200);
      expectSecurityHeaders(index);
      expect(await index.text()).toContain(htmlMarker);

      const asset = await app.request('/assets/security-fixture.js');
      expect(asset.status).toBe(200);
      expectSecurityHeaders(asset);
      expect(asset.headers.get('content-type')).toMatch(/javascript/);
      expect(await asset.text()).toContain(jsMarker);

      const fallback = await app.request('/laporan');
      expect(fallback.status).toBe(200);
      expectSecurityHeaders(fallback);
      expect(await fallback.text()).toContain(htmlMarker);

      const head = await app.request('/', { method: 'HEAD' });
      expect(head.status).toBe(200);
      expectSecurityHeaders(head);
      expect(await head.text()).toBe('');
    } finally {
      close();
    }
  });

  it('menambahkan header pada 401 session, 401 login salah, dan 429 throttle tanpa mengubah Cache-Control API', async () => {
    const { app, close } = makeApp();
    try {
      const session = await app.request('/api/auth/session');
      expect(session.status).toBe(401);
      expectSecurityHeaders(session);
      expect(session.headers.get('cache-control')).toBe('no-store');

      const legacySession = await app.request('/api/session');
      expect(legacySession.status).toBe(401);
      expectSecurityHeaders(legacySession);
      expect(legacySession.headers.get('cache-control')).toBe('no-store');

      await setupUser(app);
      const loginBody = JSON.stringify({ username: 'bendahara', passphrase: 'salah-header-fiktif' });
      for (let attempt = 0; attempt < 5; attempt += 1) {
        const wrong = await app.request('/api/auth/login', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: loginBody
        });
        expect(wrong.status).toBe(401);
        expectSecurityHeaders(wrong);
        expect(wrong.headers.get('cache-control')).toBe('no-store');
      }

      const throttled = await app.request('/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: loginBody
      });
      expect(throttled.status).toBe(429);
      expectSecurityHeaders(throttled);
      expect(throttled.headers.get('cache-control')).toBe('no-store');
    } finally {
      close();
    }
  }, 15000);

  it('menambahkan header pada API 404 nyata dan respons 403 role tidak berwenang', async () => {
    const { app, db, close } = makeApp();
    try {
      const cookie = await setupUser(app);
      const missingLogo = await app.request('/api/settings/report-logo/left', { headers: { cookie } });
      expect(missingLogo.status).toBe(404);
      expectSecurityHeaders(missingLogo);
      expect(missingLogo.headers.get('cache-control')).toBe('no-store');

      const viewerCookie = await insertViewerWithLogin(db, app);
      const forbidden = await app.request('/api/users', { headers: { cookie: viewerCookie } });
      expect(forbidden.status).toBe(403);
      expectSecurityHeaders(forbidden);
      expect(forbidden.headers.get('cache-control')).toBe('no-store');
    } finally {
      close();
    }
  });

  it('mempertahankan Cache-Control private no-store dan nosniff tunggal pada logo serta foto nota', async () => {
    const { app, db, close } = makeApp();
    try {
      const cookie = await setupUser(app);
      db.insert(reportAssets).values({ slot: 'logo_left', image: png, mime: 'image/png' }).run();
      const logo = await app.request('/api/settings/report-logo/left', { headers: { cookie } });
      expect(logo.status).toBe(200);
      expectSecurityHeaders(logo);
      expect(logo.headers.get('cache-control')).toBe('private, no-store');
      expect(logo.headers.get('content-type')).toBe('image/png');
      expect(logo.headers.get('x-content-type-options')).toBe('nosniff');
      expect(Buffer.from(await logo.arrayBuffer())).toEqual(png);

      const owner = db.select().from(users).get();
      if (!owner) throw new Error('user fixture belum ada');
      const inserted = db.insert(cashTransactions).values({
        txDate: '2026-12-20',
        accountId: 'cash',
        kind: 'other_income',
        categoryId: null,
        description: 'Foto nota fixture fiktif',
        amountSen: 1000,
        transferToAccountId: null,
        receiptImage: png,
        receiptMime: 'image/png',
        entryKind: 'normal',
        reversesTxId: null,
        idempotencyKey: 'security-header-receipt-fixture',
        recordedBy: owner.id,
        createdAt: '2026-12-20T00:00:00.000Z'
      }).returning({ id: cashTransactions.id }).get();

      const receipt = await app.request(`/api/cash-transactions/${inserted.id}/receipt`, { headers: { cookie } });
      expect(receipt.status).toBe(200);
      expectSecurityHeaders(receipt);
      expect(receipt.headers.get('cache-control')).toBe('private, no-store');
      expect(receipt.headers.get('content-type')).toBe('image/png');
      expect(receipt.headers.get('x-content-type-options')).toBe('nosniff');
      expect(Buffer.from(await receipt.arrayBuffer())).toEqual(png);
    } finally {
      close();
    }
  });
});
