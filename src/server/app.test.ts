import { describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { createDatabase } from './db/index.js';

function makeApp() {
  const database = createDatabase(':memory:');
  return { app: createApp({ db: database.db }), ...database };
}

function extractSessionCookie(response: Response): string {
  const setCookie = response.headers.get('set-cookie') ?? '';
  return setCookie.split(';')[0];
}

describe('autentikasi bendahara', () => {
  it('menjalankan setup pertama, memberi cookie session aman, dan melindungi API', async () => {
    const { app, close } = makeApp();

    const initialSetup = await app.request('/api/auth/setup');
    expect(initialSetup.status).toBe(200);
    expect(await initialSetup.json()).toEqual({ needsSetup: true });

    const unauthorized = await app.request('/api/settings');
    expect(unauthorized.status).toBe(401);

    const setup = await app.request('/api/auth/setup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ passphrase: 'passphrase-rt-1' })
    });
    expect(setup.status).toBe(200);
    const setCookie = setup.headers.get('set-cookie') ?? '';
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('Secure');
    expect(setCookie).toContain('SameSite=Lax');
    expect(setCookie).toContain('Max-Age=2592000');

    const sessionCookie = extractSessionCookie(setup);
    expect(sessionCookie).toMatch(/^kasrt_session=/);

    const session = await app.request('/api/auth/session', {
      headers: { cookie: sessionCookie }
    });
    expect(session.status).toBe(200);
    expect(await session.json()).toEqual({ username: 'bendahara' });

    const settings = await app.request('/api/settings', {
      headers: { cookie: sessionCookie }
    });
    expect(settings.status).toBe(200);
    expect(await settings.json()).toMatchObject({
      billing_open_day: 25,
      due_day: 5,
      book_cutoff_day: 24,
      monthly_fee_sen: 20000000
    });

    close();
  });

  it('menerima passphrase yang benar dan menolak yang salah saat login', async () => {
    const { app, close } = makeApp();
    await app.request('/api/auth/setup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ passphrase: 'passphrase-rt-1' })
    });

    const wrong = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ passphrase: 'salah-total' })
    });
    expect(wrong.status).toBe(401);

    const right = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ passphrase: 'passphrase-rt-1' })
    });
    expect(right.status).toBe(200);
    expect(right.headers.get('set-cookie')).toContain('kasrt_session=');

    close();
  });

  it('tidak mereset jatah login ketika header X-Forwarded-For berubah', async () => {
    const { app, close } = makeApp();
    await app.request('/api/auth/setup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ passphrase: 'passphrase-rt-1' })
    });
    const connectionEnv = {
      incoming: {
        socket: {
          remoteAddress: '198.51.100.10',
          remotePort: 41000,
          remoteFamily: 'IPv4'
        }
      }
    };

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const response = await app.request('/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': `203.0.113.${attempt}` },
        body: JSON.stringify({ passphrase: 'salah-total' })
      }, connectionEnv);
      expect(response.status).toBe(401);
    }

    const limited = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.99' },
      body: JSON.stringify({ passphrase: 'passphrase-rt-1' })
    }, connectionEnv);
    expect(limited.status).toBe(429);

    close();
  }, 15000);

  it('membatasi login setelah 5 percobaan per menit', async () => {
    const { app, close } = makeApp();
    await app.request('/api/auth/setup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ passphrase: 'passphrase-rt-1' })
    });

    let lastStatus = 0;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const response = await app.request('/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.8' },
        body: JSON.stringify({ passphrase: 'salah-total' })
      });
      lastStatus = response.status;
    }
    expect(lastStatus).toBe(401);

    const limited = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.8' },
      body: JSON.stringify({ passphrase: 'passphrase-rt-1' })
    });
    expect(limited.status).toBe(429);

    close();
  }, 15000);
});

describe('settings API', () => {
  it('menyimpan dan membaca ulang pengaturan', async () => {
    const { app, close } = makeApp();
    const setup = await app.request('/api/auth/setup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ passphrase: 'passphrase-rt-1' })
    });
    const cookie = extractSessionCookie(setup);

    const update = await app.request('/api/settings', {
      method: 'PUT',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({
        billing_open_day: 25,
        due_day: 5,
        book_cutoff_day: 24,
        monthly_fee_sen: 20000000,
        treasurer_name: 'Bendahara Fiktif'
      })
    });
    expect(update.status).toBe(200);

    const reread = await app.request('/api/settings', { headers: { cookie } });
    expect(await reread.json()).toMatchObject({
      billing_open_day: 25,
      due_day: 5,
      book_cutoff_day: 24,
      monthly_fee_sen: 20000000,
      treasurer_name: 'Bendahara Fiktif'
    });

    close();
  });

  it('menolak nilai pengaturan yang tidak valid', async () => {
    const { app, close } = makeApp();
    const setup = await app.request('/api/auth/setup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ passphrase: 'passphrase-rt-1' })
    });
    const cookie = extractSessionCookie(setup);

    const update = await app.request('/api/settings', {
      method: 'PUT',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ monthly_fee_sen: 2000000.5 })
    });
    expect(update.status).toBe(400);
    expect(await update.json()).toEqual({ error: 'Iuran bulanan harus berupa integer sen.' });

    close();
  });
});

describe('penyajian client produksi', () => {
  it('menyajikan index.html untuk rute SPA dan file statis dari clientRoot', async () => {
    const { mkdtempSync, writeFileSync, mkdirSync, rmSync } = await import('node:fs');
    const { join } = await import('node:path');
    const { tmpdir } = await import('node:os');
    const clientRoot = mkdtempSync(join(tmpdir(), 'kasrt-client-'));
    mkdirSync(join(clientRoot, 'assets'), { recursive: true });
    writeFileSync(join(clientRoot, 'index.html'), '<!doctype html><title>Kas RT-ku</title>');
    writeFileSync(join(clientRoot, 'assets', 'app.js'), 'console.log("ok")');

    const database = createDatabase(':memory:');
    const app = createApp({ db: database.db, clientRoot });

    const spa = await app.request('/pengaturan');
    expect(spa.status).toBe(200);
    expect(await spa.text()).toContain('Kas RT-ku');

    const asset = await app.request('/assets/app.js');
    expect(asset.status).toBe(200);
    expect(await asset.text()).toBe('console.log("ok")');

    database.close();
    rmSync(clientRoot, { recursive: true, force: true });
  });
});
