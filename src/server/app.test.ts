import { describe, expect, it } from 'vitest';
import argon2 from 'argon2';
import { createApp } from './app.js';
import { createDatabase } from './db/index.js';
import { bankImports, bankTxMatches, householdImportBatches, householdMonthlyHistory, householdStatusChanges, paymentAllocations, payments, settings, users, waReminders } from './db/schema.js';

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
    expect(await initialSetup.json()).toEqual({ needsSetup: true, demoMode: false });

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
    expect(await session.json()).toMatchObject({ user: { username: 'bendahara', displayName: 'Bendahara', role: 'bendahara', isActive: true } });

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

  it('membaca demo_mode dari settings pada respons setup publik', async () => {
    const { app, db, close } = makeApp();
    db.insert(settings).values({ key: 'demo_mode', value: '1' }).run();

    const response = await app.request('/api/auth/setup');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ needsSetup: true, demoMode: true });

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

  it('memakai elemen terakhir X-Forwarded-For dari proxy tepercaya untuk bucket IP login', async () => {
    const { app, close } = makeApp();
    await app.request('/api/auth/setup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ passphrase: 'passphrase-rt-1' })
    });
    const originalTrustProxyIps = process.env.TRUST_PROXY_IPS;
    process.env.TRUST_PROXY_IPS = '192.0.2.10';
    const connectionEnv = {
      incoming: {
        socket: {
          remoteAddress: '192.0.2.10',
          remotePort: 41000,
          remoteFamily: 'IPv4'
        }
      }
    };

    try {
      for (let attempt = 0; attempt < 30; attempt += 1) {
        const response = await app.request('/api/auth/login', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-forwarded-for': `203.0.113.${attempt}, 198.51.100.99` },
          body: JSON.stringify({ username: 'ab', passphrase: 'salah-total' })
        }, connectionEnv);
        expect(response.status).toBe(401);
      }

      const limited = await app.request('/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.200, 198.51.100.99' },
        body: JSON.stringify({ username: 'bendahara', passphrase: 'passphrase-rt-1' })
      }, connectionEnv);
      expect(limited.status).toBe(429);
    } finally {
      if (originalTrustProxyIps === undefined) {
        delete process.env.TRUST_PROXY_IPS;
      } else {
        process.env.TRUST_PROXY_IPS = originalTrustProxyIps;
      }
      close();
    }
  }, 15000);

  it('tetap memakai X-Forwarded-For satu elemen dari proxy tepercaya apa adanya', async () => {
    const { app, close } = makeApp();
    await app.request('/api/auth/setup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ passphrase: 'passphrase-rt-1' })
    });
    const originalTrustProxyIps = process.env.TRUST_PROXY_IPS;
    process.env.TRUST_PROXY_IPS = '192.0.2.10';
    const connectionEnv = {
      incoming: {
        socket: {
          remoteAddress: '192.0.2.10',
          remotePort: 41000,
          remoteFamily: 'IPv4'
        }
      }
    };

    try {
      for (let attempt = 0; attempt < 30; attempt += 1) {
        const response = await app.request('/api/auth/login', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-forwarded-for': '198.51.100.99' },
          body: JSON.stringify({ username: 'ab', passphrase: 'salah-total' })
        }, connectionEnv);
        expect(response.status).toBe(401);
      }

      const limited = await app.request('/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '198.51.100.99' },
        body: JSON.stringify({ username: 'bendahara', passphrase: 'passphrase-rt-1' })
      }, connectionEnv);
      expect(limited.status).toBe(429);
    } finally {
      if (originalTrustProxyIps === undefined) {
        delete process.env.TRUST_PROXY_IPS;
      } else {
        process.env.TRUST_PROXY_IPS = originalTrustProxyIps;
      }
      close();
    }
  }, 15000);

  it('menolak body login di atas 16 KB dengan 413 sebelum verifikasi argon2', async () => {
    const { app, close } = makeApp();
    await app.request('/api/auth/setup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ passphrase: 'passphrase-rt-1' })
    });
    const mutableArgon2 = argon2 as unknown as { verify: (hash: string, password: string) => Promise<boolean> };
    const originalVerify = mutableArgon2.verify;
    let verifyCalls = 0;
    mutableArgon2.verify = async (hash: string, password: string) => {
      verifyCalls += 1;
      return originalVerify(hash, password);
    };

    try {
      const response = await app.request('/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username: 'bendahara', passphrase: 'x'.repeat(17 * 1024) })
      });

      expect(response.status).toBe(413);
      expect(await response.json()).toEqual({ error: 'Permintaan terlalu besar.' });
      expect(verifyCalls).toBe(0);
    } finally {
      mutableArgon2.verify = originalVerify;
      close();
    }
  });

  it('username dengan format tidak valid dijawab generik, dihitung bucket IP, dan tidak memverifikasi argon2', async () => {
    const { app, close } = makeApp();
    await app.request('/api/auth/setup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ passphrase: 'passphrase-rt-1' })
    });
    const mutableArgon2 = argon2 as unknown as { verify: (hash: string, password: string) => Promise<boolean> };
    const originalVerify = mutableArgon2.verify;
    let verifyCalls = 0;
    mutableArgon2.verify = async (hash: string, password: string) => {
      verifyCalls += 1;
      return originalVerify(hash, password);
    };
    const loginBody = (username: string, passphrase = 'salah-total') => JSON.stringify({ username, passphrase });

    try {
      for (const username of ['a'.repeat(33), 'a'.repeat(10_000), 'ab']) {
        const response = await app.request('/api/auth/login', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: loginBody(username)
        });
        expect(response.status).toBe(401);
        expect(await response.json()).toEqual({ error: 'Username atau passphrase salah.' });
      }
      for (let attempt = 3; attempt < 30; attempt += 1) {
        const response = await app.request('/api/auth/login', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: loginBody('ab')
        });
        expect(response.status).toBe(401);
      }

      const limited = await app.request('/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: loginBody('bendahara', 'passphrase-rt-1')
      });
      expect(limited.status).toBe(429);
      expect(await limited.json()).toEqual({ error: 'Terlalu banyak percobaan masuk. Coba lagi satu menit kemudian.' });
      expect(verifyCalls).toBe(0);
    } finally {
      mutableArgon2.verify = originalVerify;
      close();
    }
  });

  it('menutup target baru dengan 429 saat bucket username dan IP sama-sama jenuh', async () => {
    const database = createDatabase(':memory:');
    const app = createApp({ db: database.db, throttleMaxKeys: 1 });
    await app.request('/api/auth/setup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ passphrase: 'passphrase-rt-1' })
    });
    const fillerEnv = {
      incoming: {
        socket: {
          remoteAddress: '192.0.2.10',
          remotePort: 41000,
          remoteFamily: 'IPv4'
        }
      }
    };
    const newIpEnv = {
      incoming: {
        socket: {
          remoteAddress: '198.51.100.20',
          remotePort: 41001,
          remoteFamily: 'IPv4'
        }
      }
    };
    const filler = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'fiktif0001', passphrase: 'salah-total' })
    }, fillerEnv);
    expect(filler.status).toBe(401);

    const mutableArgon2 = argon2 as unknown as { verify: (hash: string, password: string) => Promise<boolean> };
    const originalVerify = mutableArgon2.verify;
    let verifyCalls = 0;
    mutableArgon2.verify = async (hash: string, password: string) => {
      verifyCalls += 1;
      return originalVerify(hash, password);
    };

    try {
      for (const env of [fillerEnv, newIpEnv]) {
        const target = await app.request('/api/auth/login', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ username: 'bendahara', passphrase: 'passphrase-rt-1' })
        }, env);
        expect(target.status).toBe(429);
        expect(await target.json()).toEqual({ error: 'Terlalu banyak percobaan masuk. Coba lagi satu menit kemudian.' });
      }
      expect(verifyCalls).toBe(0);
    } finally {
      mutableArgon2.verify = originalVerify;
      database.close();
    }
  }, 15000);

  it('login sukses membersihkan penghitung throttle username', async () => {
    const { app, close } = makeApp();
    await app.request('/api/auth/setup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ passphrase: 'passphrase-rt-1' })
    });
    const loginBody = (passphrase: string) => JSON.stringify({ username: 'bendahara', passphrase });

    for (let attempt = 0; attempt < 4; attempt += 1) {
      const wrong = await app.request('/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: loginBody('salah-total')
      });
      expect(wrong.status).toBe(401);
    }
    const success = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: loginBody('passphrase-rt-1')
    });
    expect(success.status).toBe(200);

    const wrongAfterSuccess = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: loginBody('salah-total')
    });
    expect(wrongAfterSuccess.status).toBe(401);
    const stillAllowed = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: loginBody('passphrase-rt-1')
    });
    expect(stillAllowed.status).toBe(200);

    close();
  }, 15000);

  it('username valid yang tidak ada tetap diverifikasi ke hash dummy', async () => {
    const { app, close } = makeApp();
    await app.request('/api/auth/setup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ passphrase: 'passphrase-rt-1' })
    });
    const mutableArgon2 = argon2 as unknown as { verify: (hash: string, password: string) => Promise<boolean> };
    const originalVerify = mutableArgon2.verify;
    let verifyCalls = 0;
    mutableArgon2.verify = async (hash: string, password: string) => {
      verifyCalls += 1;
      return originalVerify(hash, password);
    };

    try {
      const response = await app.request('/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username: 'tidak-ada', passphrase: 'salah-total' })
      });

      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({ error: 'Username atau passphrase salah.' });
      expect(verifyCalls).toBe(1);
    } finally {
      mutableArgon2.verify = originalVerify;
      close();
    }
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

  it('menolak demo_mode lewat API dan tidak membawanya di respons settings', async () => {
    const { app, db, close } = makeApp();
    const setup = await app.request('/api/auth/setup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ passphrase: 'passphrase-rt-1' })
    });
    const cookie = extractSessionCookie(setup);

    const update = await app.request('/api/settings', {
      method: 'PUT',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ demo_mode: '0' })
    });
    expect(update.status).toBe(400);
    expect(await update.json()).toEqual({ error: 'Pengaturan tidak dikenal: demo_mode.' });

    db.insert(settings).values({ key: 'demo_mode', value: '1' }).run();
    const response = await app.request('/api/settings', { headers: { cookie } });
    expect(response.status).toBe(200);
    expect(await response.json()).not.toHaveProperty('demo_mode');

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

async function authedCookie(app: ReturnType<typeof createApp>): Promise<string> {
  const setup = await app.request('/api/auth/setup', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ passphrase: 'passphrase-rt-1' })
  });
  return extractSessionCookie(setup);
}

describe('households API', () => {
  it('membuat, membaca, mengubah, dan menghapus kavling dengan kode unik otomatis', async () => {
    const { app, close } = makeApp();
    const cookie = await authedCookie(app);

    const created = await app.request('/api/households', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({
        house_number: 6,
        house_letter: 'A',
        head_name: 'Kepala Fiktif 6A',
        wa_phone: '081200000006',
        billing_start_month: '2026-09',
        opening_arrears_months: 2
      })
    });
    expect(created.status).toBe(201);
    const createdBody = await created.json();
    expect(createdBody).toMatchObject({
      house_number: 6,
      house_letter: 'A',
      label: '6A',
      unique_code: 61,
      opening_arrears_months: 2,
      status_changes: []
    });

    const updated = await app.request(`/api/households/${createdBody.id}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({
        house_number: 6,
        house_letter: 'B',
        head_name: 'Kepala Fiktif 6B',
        wa_phone: null,
        billing_start_month: '2026-10',
        opening_arrears_months: 1
      })
    });
    expect(updated.status).toBe(200);
    expect(await updated.json()).toMatchObject({
      label: '6B',
      unique_code: 62,
      head_name: 'Kepala Fiktif 6B',
      wa_phone: null
    });

    const listed = await app.request('/api/households', { headers: { cookie } });
    expect(listed.status).toBe(200);
    expect(await listed.json()).toHaveLength(1);

    const removed = await app.request(`/api/households/${createdBody.id}`, {
      method: 'DELETE',
      headers: { cookie }
    });
    expect(removed.status).toBe(200);
    const empty = await app.request('/api/households', { headers: { cookie } });
    expect(await empty.json()).toEqual([]);

    close();
  });

  it('menolak nomor rumah duplikat, nomor 100, dan huruf setelah I', async () => {
    const { app, close } = makeApp();
    const cookie = await authedCookie(app);
    async function create(houseNumber: number, houseLetter: string) {
      return app.request('/api/households', {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify({
          house_number: houseNumber,
          house_letter: houseLetter,
          head_name: 'Kepala Fiktif',
          wa_phone: null,
          billing_start_month: '2026-09',
          opening_arrears_months: 0
        })
      });
    }

    expect((await create(6, 'A')).status).toBe(201);
    const duplicate = await create(6, 'A');
    expect(duplicate.status).toBe(400);
    expect(await duplicate.json()).toEqual({ error: 'Nomor rumah sudah terdaftar.' });
    expect(await (await create(100, '')).json()).toEqual({ error: 'Nomor rumah harus kurang dari 100.' });
    expect(await (await create(6, 'J')).json()).toEqual({ error: 'Huruf rumah hanya boleh A sampai I.' });

    close();
  });

  it('menolak penghapusan kavling yang sudah memiliki entri pembayaran agar ledger tetap utuh', async () => {
    const { app, close } = makeApp();
    const cookie = await authedCookie(app);
    const household = await createHouseholdForPayment(app, cookie);
    const payment = await app.request('/api/payments', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({
        household_id: household.id,
        paid_on: '2026-12-01',
        months_count: 1,
        method: 'transfer',
        account_id: 'bca'
      })
    });
    expect(payment.status).toBe(201);

    const removed = await app.request(`/api/households/${household.id}`, {
      method: 'DELETE',
      headers: { cookie }
    });
    expect(removed.status).toBe(400);
    expect(await removed.json()).toEqual({ error: 'Kavling yang sudah memiliki pembayaran tidak dapat dihapus.' });

    close();
  });

  it('menolak penghapusan kavling yang sudah memiliki catatan pengingat WA', async () => {
    const { app, db, close } = makeApp();
    const cookie = await authedCookie(app);
    const household = await createHouseholdForPayment(app, cookie);
    const reminder = await app.request(`/api/households/${household.id}/reminders`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ kind: 'reminder', message: 'Pengingat fiktif' })
    });
    expect(reminder.status).toBe(201);

    const removed = await app.request(`/api/households/${household.id}`, {
      method: 'DELETE',
      headers: { cookie }
    });
    expect(removed.status).toBe(400);
    expect(await removed.json()).toEqual({ error: 'Kavling yang sudah memiliki catatan pengingat WA tidak dapat dihapus.' });

    const listed = await app.request('/api/households', { headers: { cookie } });
    expect(listed.status).toBe(200);
    expect((await listed.json()).map((row: { id: number }) => row.id)).toContain(household.id);
    expect(db.select().from(waReminders).all()).toHaveLength(1);

    close();
  });

  it('menolak penghapusan kavling kandidat antrean manual sampai barisnya diproses bukan iuran', async () => {
    const { app, db, close } = makeApp();
    const cookie = await authedCookie(app);
    const household = await createHouseholdForPayment(app, cookie);
    const match = db.insert(bankTxMatches).values({
      dedupeKey: 'fiktif-manual-delete-guard',
      txDate: '2026-12-01',
      amountSen: 20_006_100,
      bookMonth: '2026-11',
      status: 'manual',
      matchReason: 'kandidat fiktif untuk tes',
      householdId: household.id,
      monthsCount: null,
      paymentId: null,
      createdAt: '2026-12-01T10:00:00.000Z',
      resolvedAt: null
    }).returning().get();

    const removed = await app.request(`/api/households/${household.id}`, {
      method: 'DELETE',
      headers: { cookie }
    });
    expect(removed.status).toBe(400);
    expect(await removed.json()).toEqual({
      error: 'Kavling ini masih menjadi kandidat di antrean manual mutasi bank. Proses dulu di sana, "Konfirmasi iuran" ke rumah yang benar atau tandai "Bukan iuran", lalu hapus kavling.'
    });

    const discard = await app.request(`/api/bank-transactions/${match.id}/not-iuran`, {
      method: 'POST',
      headers: { cookie }
    });
    expect(discard.status).toBe(200);
    const removedAfterDiscard = await app.request(`/api/households/${household.id}`, {
      method: 'DELETE',
      headers: { cookie }
    });
    expect(removedAfterDiscard.status).toBe(200);
    expect(await removedAfterDiscard.json()).toEqual({ ok: true });

    close();
  });

  it('menghapus kavling tanpa jejak restrict beserta riwayat statusnya', async () => {
    const { app, db, close } = makeApp();
    const cookie = await authedCookie(app);
    const household = await createHouseholdForPayment(app, cookie);
    const status = await app.request(`/api/households/${household.id}/status-changes`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ status: 'kosong', effective_month: '2026-12' })
    });
    expect(status.status).toBe(201);

    const removed = await app.request(`/api/households/${household.id}`, {
      method: 'DELETE',
      headers: { cookie }
    });
    expect(removed.status).toBe(200);
    expect(await removed.json()).toEqual({ ok: true });
    const listed = await app.request('/api/households', { headers: { cookie } });
    expect(await listed.json()).toEqual([]);
    expect(db.select().from(householdStatusChanges).all()).toEqual([]);

    close();
  });

  it('menjaga penyalahgunaan DELETE kavling: tanpa sesi 401, id tidak dikenal 404, id non-angka bukan 500', async () => {
    const { app, close } = makeApp();
    const cookie = await authedCookie(app);

    const unauthenticated = await app.request('/api/households/1', { method: 'DELETE' });
    expect(unauthenticated.status).toBe(401);

    const missing = await app.request('/api/households/99999', {
      method: 'DELETE',
      headers: { cookie }
    });
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({ error: 'Kavling tidak ditemukan.' });

    const nonNumeric = await app.request('/api/households/bukan-angka', {
      method: 'DELETE',
      headers: { cookie }
    });
    expect(nonNumeric.status).toBe(404);
    expect(await nonNumeric.json()).toEqual({ error: 'Kavling tidak ditemukan.' });

    close();
  });

  it('menyimpan riwayat status dan menghitung status per bulan untuk transisi dihuni-disita-dihuni', async () => {
    const { app, close } = makeApp();
    const cookie = await authedCookie(app);
    const created = await app.request('/api/households', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({
        house_number: 10,
        house_letter: '',
        head_name: 'Kepala Fiktif 10',
        wa_phone: null,
        billing_start_month: '2026-09',
        opening_arrears_months: 0
      })
    });
    const household = await created.json();

    for (const change of [
      { status: 'disita', effective_month: '2027-01' },
      { status: 'dihuni', effective_month: '2027-06' }
    ]) {
      const response = await app.request(`/api/households/${household.id}/status-changes`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify(change)
      });
      expect(response.status).toBe(201);
    }

    const statuses = await app.request(`/api/households/${household.id}/status-at?month=2027-03`, { headers: { cookie } });
    expect(await statuses.json()).toEqual({ month: '2027-03', status: 'disita' });
    const again = await app.request(`/api/households/${household.id}/status-at?month=2027-06`, { headers: { cookie } });
    expect(await again.json()).toEqual({ month: '2027-06', status: 'dihuni' });

    close();
  });

  it('mengimpor CSV fiktif dan melaporkan baris diterima serta ditolak', async () => {
    const { app, close } = makeApp();
    const cookie = await authedCookie(app);
    const rows = ['nomor,nama KK,WA,bulan mulai iuran,saldo awal tunggakan'];
    for (let number = 1; number <= 46; number += 1) {
      rows.push(`${number},Kepala Fiktif ${number},,2026-09,0`);
    }
    rows.push('100,Kepala Fiktif 100,,2026-09,0');

    const response = await app.request('/api/households/import', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ csv: rows.join('\n') })
    });
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toEqual({
      accepted_count: 46,
      rejected_count: 1,
      rejected: [{ row_number: 48, reason: 'Nomor rumah harus kurang dari 100.' }]
    });

    const listed = await app.request('/api/households', { headers: { cookie } });
    expect((await listed.json()).length).toBe(46);

    close();
  });
});


async function createHouseholdForPayment(app: ReturnType<typeof createApp>, cookie: string, overrides: Record<string, unknown> = {}) {
  const response = await app.request('/api/households', {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({
      house_number: 6,
      house_letter: 'A',
      head_name: 'Kepala Fiktif 6A',
      wa_phone: null,
      billing_start_month: '2026-09',
      opening_arrears_months: 0,
      ...overrides
    })
  });
  expect(response.status).toBe(201);
  return response.json();
}

describe('payments API', () => {
  it('menyediakan akun BCA dan Cash untuk form pembayaran', async () => {
    const { app, close } = makeApp();
    const cookie = await authedCookie(app);

    const response = await app.request('/api/accounts', { headers: { cookie } });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual([
      { id: 'bca', name: 'Rekening BCA' },
      { id: 'cash', name: 'Cash' }
    ]);

    close();
  });

  it('mempratinjau alokasi bulan sebelum pembayaran disimpan', async () => {
    const { app, close } = makeApp();
    const cookie = await authedCookie(app);
    const household = await createHouseholdForPayment(app, cookie, { opening_arrears_months: 2 });

    const response = await app.request('/api/payments/preview', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ household_id: household.id, paid_on: '2026-12-01', months_count: 3 })
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      household_id: household.id,
      amount_sen: 60_000_000,
      allocations: [
        { bill_month: '2026-12', amount_sen: 20_000_000, is_opening_arrears: false },
        { bill_month: '2026-07', amount_sen: 20_000_000, is_opening_arrears: true },
        { bill_month: '2026-08', amount_sen: 20_000_000, is_opening_arrears: true }
      ]
    });

    close();
  });

  it('menyimpan pembayaran manual dengan metode, akun, pencatat, dan alokasi atomik', async () => {
    const { app, close } = makeApp();
    const cookie = await authedCookie(app);
    const household = await createHouseholdForPayment(app, cookie);

    const response = await app.request('/api/payments', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({
        household_id: household.id,
        paid_on: '2026-12-01',
        months_count: 3,
        method: 'transfer',
        account_id: 'bca',
        idempotency_key: 'payment-test-1'
      })
    });
    expect(response.status).toBe(201);
    const payment = await response.json();
    expect(payment).toMatchObject({
      household_id: household.id,
      household_label: '6A',
      paid_on: '2026-12-01',
      months_count: 3,
      amount_sen: 60_000_000,
      method: 'transfer',
      account_id: 'bca',
      account_name: 'Rekening BCA',
      entry_kind: 'normal',
      reverses_payment_id: null,
      reversed_by_payment_id: null,
      recorded_by_username: 'bendahara'
    });
    expect(payment.allocations).toEqual([
      { bill_month: '2026-12', amount_sen: 20_000_000, is_opening_arrears: false },
      { bill_month: '2026-09', amount_sen: 20_000_000, is_opening_arrears: false },
      { bill_month: '2026-10', amount_sen: 20_000_000, is_opening_arrears: false }
    ]);

    const listed = await app.request('/api/payments', { headers: { cookie } });
    expect(listed.status).toBe(200);
    expect(await listed.json()).toHaveLength(1);

    close();
  });

  it('bersifat idempoten untuk idempotency_key yang sama', async () => {
    const { app, close } = makeApp();
    const cookie = await authedCookie(app);
    const household = await createHouseholdForPayment(app, cookie);
    const payload = {
      household_id: household.id,
      paid_on: '2026-12-01',
      months_count: 1,
      method: 'cash',
      account_id: 'cash',
      idempotency_key: 'payment-test-idempotent'
    };

    const first = await app.request('/api/payments', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify(payload)
    });
    const second = await app.request('/api/payments', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify(payload)
    });
    expect(first.status).toBe(201);
    expect(second.status).toBe(200);
    expect((await first.json()).id).toBe((await second.json()).id);
    const listed = await app.request('/api/payments', { headers: { cookie } });
    expect(await listed.json()).toHaveLength(1);

    close();
  });

  it('melewati bulan yang sudah lunas saat pembayaran berikutnya dicatat', async () => {
    const { app, close } = makeApp();
    const cookie = await authedCookie(app);
    const household = await createHouseholdForPayment(app, cookie);
    const payload = {
      household_id: household.id,
      paid_on: '2026-12-01',
      months_count: 1,
      method: 'transfer',
      account_id: 'bca'
    };

    const first = await app.request('/api/payments', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify(payload)
    });
    expect(first.status).toBe(201);
    const second = await app.request('/api/payments', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ ...payload, months_count: 1, paid_on: '2026-12-02' })
    });
    expect(second.status).toBe(201);
    const duplicateAttempt = await app.request('/api/payments', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ ...payload, months_count: 1, paid_on: '2026-12-03' })
    });
    expect(duplicateAttempt.status).toBe(201);
    const secondBody = await second.json();
    const created = await duplicateAttempt.json();
    expect(secondBody.allocations[0].bill_month).toBe('2026-09');
    expect(created.allocations[0].bill_month).toBe('2026-10');

    close();
  });

  it('membuat reversal berpasangan, menghapus efek hitungan, dan mengizinkan bulan yang sama dibayar ulang', async () => {
    const { app, close } = makeApp();
    const cookie = await authedCookie(app);
    const household = await createHouseholdForPayment(app, cookie);
    const created = await app.request('/api/payments', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({
        household_id: household.id,
        paid_on: '2026-12-01',
        months_count: 1,
        method: 'transfer',
        account_id: 'bca'
      })
    });
    const original = await created.json();

    const reversalResponse = await app.request(`/api/payments/${original.id}/reversal`, {
      method: 'POST',
      headers: { cookie }
    });
    expect(reversalResponse.status).toBe(201);
    const reversal = await reversalResponse.json();
    expect(reversal).toMatchObject({
      household_id: household.id,
      entry_kind: 'reversal',
      reverses_payment_id: original.id,
      amount_sen: -original.amount_sen,
      method: original.method,
      account_id: original.account_id,
      reversed_by_payment_id: null
    });
    expect(reversal.allocations).toEqual([
      { bill_month: '2026-12', amount_sen: -20_000_000, is_opening_arrears: false }
    ]);

    const listed = await app.request('/api/payments', { headers: { cookie } });
    const payments = await listed.json();
    expect(payments).toHaveLength(2);
    expect(payments.find((payment: { id: number }) => payment.id === original.id)).toMatchObject({
      entry_kind: 'normal',
      reversed_by_payment_id: reversal.id
    });
    expect(payments.find((payment: { id: number }) => payment.id === reversal.id)).toMatchObject({
      entry_kind: 'reversal',
      reverses_payment_id: original.id
    });

    const repaid = await app.request('/api/payments', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({
        household_id: household.id,
        paid_on: '2026-12-01',
        months_count: 1,
        method: 'cash',
        account_id: 'cash'
      })
    });
    expect(repaid.status).toBe(201);
    expect((await repaid.json()).allocations[0]).toEqual({
      bill_month: '2026-12',
      amount_sen: 20_000_000,
      is_opening_arrears: false
    });

    close();
  });

  it('mempertahankan tanda tunggakan lama pada alokasi walau bulan mulai iuran rumah dikoreksi', async () => {
    const { app, close } = makeApp();
    const cookie = await authedCookie(app);
    const household = await createHouseholdForPayment(app, cookie, { opening_arrears_months: 2 });
    const created = await app.request('/api/payments', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({
        household_id: household.id,
        paid_on: '2026-12-01',
        months_count: 3,
        method: 'transfer',
        account_id: 'bca'
      })
    });
    expect(created.status).toBe(201);

    const updated = await app.request(`/api/households/${household.id}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({
        house_number: 6,
        house_letter: 'A',
        head_name: 'Kepala Fiktif 6A',
        wa_phone: null,
        billing_start_month: '2026-06',
        opening_arrears_months: 2
      })
    });
    expect(updated.status).toBe(200);

    const listed = await app.request('/api/payments', { headers: { cookie } });
    const payments = await listed.json();
    expect(payments[0].allocations).toEqual([
      { bill_month: '2026-12', amount_sen: 20_000_000, is_opening_arrears: false },
      { bill_month: '2026-07', amount_sen: 20_000_000, is_opening_arrears: true },
      { bill_month: '2026-08', amount_sen: 20_000_000, is_opening_arrears: true }
    ]);

    close();
  });

  it('menolak input pembayaran yang tidak valid dengan pesan jelas', async () => {
    const { app, close } = makeApp();
    const cookie = await authedCookie(app);
    const household = await createHouseholdForPayment(app, cookie);

    const response = await app.request('/api/payments', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({
        household_id: household.id,
        paid_on: '2026-12-01',
        months_count: 13,
        method: 'transfer',
        account_id: 'bca'
      })
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'Jumlah bulan harus berupa integer 1 sampai 12.' });

    close();
  });
});

describe('arrears API', () => {
  async function pay(app: ReturnType<typeof createApp>, cookie: string, householdId: number, paidOn: string, monthsCount: number) {
    const response = await app.request('/api/payments', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({
        household_id: householdId,
        paid_on: paidOn,
        months_count: monthsCount,
        method: 'transfer',
        account_id: 'bca'
      })
    });
    expect(response.status).toBe(201);
  }

  it('menolak tanggal tidak valid', async () => {
    const { app, close } = makeApp();
    const cookie = await authedCookie(app);

    const response = await app.request('/api/arrears?date=bukan-tanggal', { headers: { cookie } });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'Tanggal harus memakai format YYYY-MM-DD.' });

    close();
  });

  it('mengurutkan rumah dari total tunggakan terbesar dan memisahkan tagihan berjalan', async () => {
    const { app, close } = makeApp();
    const cookie = await authedCookie(app);
    const sixA = await createHouseholdForPayment(app, cookie);
    const ten = await createHouseholdForPayment(app, cookie, {
      house_number: 10,
      house_letter: '',
      head_name: 'Kepala Fiktif 10'
    });
    const paidUp = await createHouseholdForPayment(app, cookie, {
      house_number: 1,
      house_letter: '',
      head_name: 'Kepala Fiktif 1'
    });
    await pay(app, cookie, sixA.id, '2026-09-01', 1);
    await pay(app, cookie, paidUp.id, '2026-09-01', 4);

    const response = await app.request('/api/arrears?date=2026-12-06', { headers: { cookie } });
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.date).toBe('2026-12-06');
    expect(body.households.map((row: { household_label: string }) => row.household_label)).toEqual(['10', '6A']);

    expect(body.households[0]).toMatchObject({
      household_id: ten.id,
      household_label: '10',
      head_name: 'Kepala Fiktif 10',
      arrears_months: 4,
      total_amount_sen: 80_000_000,
      running: null
    });
    expect(body.households[0].arrears.map((entry: { month: string }) => entry.month)).toEqual(['2026-09', '2026-10', '2026-11', '2026-12']);
    expect(body.households[1]).toMatchObject({
      household_id: sixA.id,
      household_label: '6A',
      arrears_months: 3,
      total_amount_sen: 60_000_000,
      running: null
    });
    expect(body.households[1].arrears.map((entry: { month: string }) => entry.month)).toEqual(['2026-10', '2026-11', '2026-12']);

    close();
  });

  it('memisahkan iuran yang sudah dibuka tetapi belum jatuh tempo sebagai running', async () => {
    const { app, close } = makeApp();
    const cookie = await authedCookie(app);
    const household = await createHouseholdForPayment(app, cookie);
    await pay(app, cookie, household.id, '2026-09-01', 1);

    const response = await app.request('/api/arrears?date=2026-11-25', { headers: { cookie } });
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.households).toHaveLength(1);
    expect(body.households[0].arrears.map((entry: { month: string }) => entry.month)).toEqual(['2026-10', '2026-11']);
    expect(body.households[0].running).toEqual({ month: '2026-12', amount_sen: 20_000_000 });
    expect(body.households[0].total_amount_sen).toBe(40_000_000);

    close();
  });

  it('tidak membekukan tunggakan sebelum bulan sita berlaku dan membekukannya saat bulan sita tiba', async () => {
    const { app, close } = makeApp();
    const cookie = await authedCookie(app);
    const household = await createHouseholdForPayment(app, cookie, { opening_arrears_months: 1 });
    await pay(app, cookie, household.id, '2026-09-01', 1);
    const status = await app.request(`/api/households/${household.id}/status-changes`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ status: 'disita', effective_month: '2027-01' })
    });
    expect(status.status).toBe(201);

    const beforeSeizure = await app.request('/api/arrears?date=2026-12-25', { headers: { cookie } });
    expect(beforeSeizure.status).toBe(200);
    const beforeBody = await beforeSeizure.json();
    expect(beforeBody.households).toHaveLength(1);
    expect(beforeBody.households[0].arrears.map((entry: { month: string; frozen: boolean }) => [entry.month, entry.frozen])).toEqual([
      ['2026-08', false],
      ['2026-10', false],
      ['2026-11', false],
      ['2026-12', false]
    ]);
    expect(beforeBody.households[0].arrears_months).toBe(4);
    expect(beforeBody.households[0].total_amount_sen).toBe(80_000_000);
    expect(beforeBody.households[0].running).toBeNull();

    const atSeizure = await app.request('/api/arrears?date=2027-01-10', { headers: { cookie } });
    expect(atSeizure.status).toBe(200);
    const atBody = await atSeizure.json();
    expect(atBody.households[0].arrears.every((entry: { frozen: boolean }) => entry.frozen)).toBe(true);
    expect(atBody.households[0].arrears_months).toBe(0);
    expect(atBody.households[0].total_amount_sen).toBe(0);

    close();
  });

  it('menghitung kembali bulan setelah rumah kembali dihuni tanpa mengaktifkan tunggakan pra-sita', async () => {
    const { app, close } = makeApp();
    const cookie = await authedCookie(app);
    const household = await createHouseholdForPayment(app, cookie);
    await pay(app, cookie, household.id, '2026-09-01', 1);
    for (const change of [
      { status: 'disita', effective_month: '2027-01' },
      { status: 'dihuni', effective_month: '2027-06' }
    ]) {
      const status = await app.request(`/api/households/${household.id}/status-changes`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify(change)
      });
      expect(status.status).toBe(201);
    }

    const response = await app.request('/api/arrears?date=2027-06-10', { headers: { cookie } });
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.households).toHaveLength(1);
    expect(body.households[0].arrears.map((entry: { month: string; frozen: boolean }) => [entry.month, entry.frozen])).toEqual([
      ['2026-10', true],
      ['2026-11', true],
      ['2026-12', true],
      ['2027-06', false]
    ]);
    expect(body.households[0].arrears_months).toBe(1);
    expect(body.households[0].total_amount_sen).toBe(20_000_000);

    close();
  });

  it('menandai tunggakan pra-sita dan blok lama sebagai frozen tanpa menghitung total aktif', async () => {
    const { app, close } = makeApp();
    const cookie = await authedCookie(app);
    const household = await createHouseholdForPayment(app, cookie, { opening_arrears_months: 1 });
    await pay(app, cookie, household.id, '2026-09-01', 1);
    const status = await app.request(`/api/households/${household.id}/status-changes`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ status: 'disita', effective_month: '2026-12' })
    });
    expect(status.status).toBe(201);

    const response = await app.request('/api/arrears?date=2026-12-06', { headers: { cookie } });
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.households).toHaveLength(1);
    expect(body.households[0].arrears.map((entry: { month: string; frozen: boolean }) => [entry.month, entry.frozen])).toEqual([
      ['2026-08', true],
      ['2026-10', true],
      ['2026-11', true]
    ]);
    expect(body.households[0].arrears_months).toBe(0);
    expect(body.households[0].total_amount_sen).toBe(0);
    expect(body.households[0].running).toBeNull();

    close();
  });
});


describe('reminders API', () => {
  async function setBcaSettings(app: ReturnType<typeof createApp>, cookie: string) {
    const response = await app.request('/api/settings', {
      method: 'PUT',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({
        bca_account_no: '1234567890',
        bca_account_name: 'Bendahara Fiktif'
      })
    });
    expect(response.status).toBe(200);
  }

  it('menyajikan skenario 6A: tunggakan Okt-Nov, tagihan Des, total, nominal unik, pesan, dan URL WA', async () => {
    const { app, close } = makeApp();
    const cookie = await authedCookie(app);
    await setBcaSettings(app, cookie);
    const household = await createHouseholdForPayment(app, cookie, {
      wa_phone: '0812-3456 7890',
      billing_start_month: '2026-10'
    });

    const response = await app.request('/api/reminders?date=2026-12-01', { headers: { cookie } });
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toMatchObject({
      date: '2026-12-01',
      due_day: 5,
      billing_open_day: 25,
      book_cutoff_day: 24,
      bca_account_no: '1234567890',
      bca_account_name: 'Bendahara Fiktif',
      last_bank_import_at: null
    });
    expect(body.households).toHaveLength(1);
    const row = body.households[0];
    expect(row).toMatchObject({
      household_id: household.id,
      household_label: '6A',
      head_name: 'Kepala Fiktif 6A',
      wa_phone: '0812-3456 7890',
      unique_code: 61,
      running: { month: '2026-12', amount_sen: 20_000_000 },
      total_amount_sen: 60_000_000,
      transfer_amount_sen: 60_006_100,
      last_reminded_at: null,
      warned_recently: false
    });
    expect(row.arrears).toEqual([
      { month: '2026-10', amount_sen: 20_000_000, is_opening_arrears: false },
      { month: '2026-11', amount_sen: 20_000_000, is_opening_arrears: false }
    ]);
    expect(row.message).toContain('- iuran Oktober 2026 sebesar Rp200.000');
    expect(row.message).toContain('- iuran November 2026 sebesar Rp200.000');
    expect(row.message).toContain('Tagihan berjalan: iuran Desember 2026 Rp200.000, jatuh tempo 5 Des 2026');
    expect(row.message).toContain('Total tagihan Rp600.000');
    expect(row.message).toContain('transfer Rp600.061');
    expect(row.wa_url).toBe(`https://wa.me/6281234567890?text=${encodeURIComponent(row.message)}`);

    close();
  });

  it('menyajikan tahun pada tagihan berjalan dan batas transfer sesuai status siklus lintas tahun', async () => {
    const { app, close } = makeApp();
    const cookie = await authedCookie(app);
    await setBcaSettings(app, cookie);
    await createHouseholdForPayment(app, cookie, {
      billing_start_month: '2026-11'
    });

    const opened = await app.request('/api/reminders?date=2026-12-26', { headers: { cookie } });
    expect(opened.status).toBe(200);
    const openedRow = (await opened.json()).households[0];
    expect(openedRow.arrears).toEqual([
      { month: '2026-11', amount_sen: 20_000_000, is_opening_arrears: false },
      { month: '2026-12', amount_sen: 20_000_000, is_opening_arrears: false }
    ]);
    expect(openedRow.running).toEqual({ month: '2027-01', amount_sen: 20_000_000 });
    expect(openedRow.total_amount_sen).toBe(60_000_000);
    expect(openedRow.transfer_amount_sen).toBe(60_006_100);
    expect(openedRow.message).toContain('- iuran November 2026 sebesar Rp200.000');
    expect(openedRow.message).toContain('- iuran Desember 2026 sebesar Rp200.000');
    expect(openedRow.message).toContain('Tagihan berjalan: iuran Januari 2027 Rp200.000, jatuh tempo 5 Jan 2027');
    expect(openedRow.message).toContain('a.n. Bendahara Fiktif paling lambat 5 Jan 2027.');

    const dueDay = await app.request('/api/reminders?date=2027-01-05', { headers: { cookie } });
    expect(dueDay.status).toBe(200);
    const dueDayRow = (await dueDay.json()).households[0];
    expect(dueDayRow.running).toEqual({ month: '2027-01', amount_sen: 20_000_000 });
    expect(dueDayRow.message).toContain('a.n. Bendahara Fiktif paling lambat 5 Jan 2027.');

    const passed = await app.request('/api/reminders?date=2027-01-10', { headers: { cookie } });
    expect(passed.status).toBe(200);
    const passedRow = (await passed.json()).households[0];
    expect(passedRow.arrears).toEqual([
      { month: '2026-11', amount_sen: 20_000_000, is_opening_arrears: false },
      { month: '2026-12', amount_sen: 20_000_000, is_opening_arrears: false },
      { month: '2027-01', amount_sen: 20_000_000, is_opening_arrears: false }
    ]);
    expect(passedRow.running).toBeNull();
    expect(passedRow.total_amount_sen).toBe(60_000_000);
    expect(passedRow.transfer_amount_sen).toBe(60_006_100);
    expect(passedRow.message).toContain('a.n. Bendahara Fiktif untuk melunasi tunggakan.');
    expect(passedRow.message).not.toContain('sebelum 5 Jan 2027');
    expect(passedRow.message).not.toContain('paling lambat 5 Jan 2027');
    expect(passedRow.message).not.toContain('5 Jan 2027');

    close();
  });

  it('mempertahankan render jatuh_tempo pada template kustom saat siklus due_passed', async () => {
    const { app, close } = makeApp();
    const cookie = await authedCookie(app);
    await createHouseholdForPayment(app, cookie, {
      billing_start_month: '2026-11'
    });
    const settingsResponse = await app.request('/api/settings', {
      method: 'PUT',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ wa_reminder_template: 'Batas sebelum {jatuh_tempo}' })
    });
    expect(settingsResponse.status).toBe(200);

    const response = await app.request('/api/reminders?date=2027-01-10', { headers: { cookie } });
    expect(response.status).toBe(200);
    const row = (await response.json()).households[0];
    expect(row.message).toBe('Batas sebelum 5 Jan 2027');

    close();
  });

  it('mengurutkan kavling seri secara natural dan tetap mendahulukan tunggakan lebih besar', async () => {
    const { app, close } = makeApp();
    const cookie = await authedCookie(app);
    for (const household of [
      { house_number: 10, house_letter: '', billing_start_month: '2026-11' },
      { house_number: 2, house_letter: '', billing_start_month: '2026-11' },
      { house_number: 6, house_letter: 'A', billing_start_month: '2026-11' },
      { house_number: 6, house_letter: '', billing_start_month: '2026-11' },
      { house_number: 20, house_letter: '', billing_start_month: '2026-10' }
    ]) {
      await createHouseholdForPayment(app, cookie, household);
    }

    const response = await app.request('/api/reminders?date=2026-12-01', { headers: { cookie } });
    expect(response.status).toBe(200);
    const rows = (await response.json()).households;
    expect(rows.map((row: { household_label: string }) => row.household_label)).toEqual(['20', '2', '6', '6A', '10']);
    expect(rows[0].arrears).toHaveLength(2);
    for (const row of rows.slice(1)) {
      expect(row.arrears).toHaveLength(1);
    }

    close();
  });

  it('menyajikan pesan tagihan berjalan pada 26 Nov untuk rumah tanpa tunggakan', async () => {
    const { app, close } = makeApp();
    const cookie = await authedCookie(app);
    const household = await createHouseholdForPayment(app, cookie);
    const payment = await app.request('/api/payments', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({
        household_id: household.id,
        paid_on: '2026-09-01',
        months_count: 3,
        method: 'transfer',
        account_id: 'bca'
      })
    });
    expect(payment.status).toBe(201);

    const response = await app.request('/api/reminders?date=2026-11-26', { headers: { cookie } });
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.households).toHaveLength(1);
    expect(body.households[0].arrears).toEqual([]);
    expect(body.households[0].running).toEqual({ month: '2026-12', amount_sen: 20_000_000 });
    expect(body.households[0].message).toContain('iuran Desember 2026 Rp200.000, jatuh tempo 5 Des 2026');
    expect(body.households[0].message).not.toContain('Tunggakan:');

    close();
  });

  it('menyaring rumah disita, tetap menyertakan rumah kosong, dan memberi wa_url null tanpa nomor WA', async () => {
    const { app, close } = makeApp();
    const cookie = await authedCookie(app);
    const seized = await createHouseholdForPayment(app, cookie, {
      house_number: 8,
      house_letter: '',
      head_name: 'Kepala Fiktif 8',
      wa_phone: '081200000008'
    });
    const emptyHouse = await createHouseholdForPayment(app, cookie, {
      house_number: 9,
      house_letter: '',
      head_name: 'Kepala Fiktif 9',
      wa_phone: '081200000009'
    });
    const noPhone = await createHouseholdForPayment(app, cookie, {
      house_number: 11,
      house_letter: '',
      head_name: 'Kepala Fiktif 11',
      wa_phone: null
    });
    for (const [household, status] of [[seized, 'disita'], [emptyHouse, 'kosong']] as const) {
      const response = await app.request(`/api/households/${household.id}/status-changes`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify({ status, effective_month: '2026-09' })
      });
      expect(response.status).toBe(201);
    }

    const response = await app.request('/api/reminders?date=2026-12-10', { headers: { cookie } });
    expect(response.status).toBe(200);
    const body = await response.json();
    const labels = body.households.map((row: { household_label: string }) => row.household_label);
    expect(labels).toContain('9');
    expect(labels).toContain('11');
    expect(labels).not.toContain('8');
    const emptyRow = body.households.find((row: { household_id: number }) => row.household_id === emptyHouse.id);
    expect(emptyRow.wa_url).toContain('https://wa.me/6281200000009?text=');
    const noPhoneRow = body.households.find((row: { household_id: number }) => row.household_id === noPhone.id);
    expect(noPhoneRow.wa_phone).toBeNull();
    expect(noPhoneRow.wa_url).toBeNull();

    close();
  });

  it('tetap menyertakan rumah yang kembali dihuni hanya dengan tagihan berjalan, tanpa bulan frozen', async () => {
    const { app, close } = makeApp();
    const cookie = await authedCookie(app);
    const household = await createHouseholdForPayment(app, cookie, {
      house_number: 10,
      house_letter: '',
      head_name: 'Kepala Fiktif 10',
      wa_phone: '081200000010'
    });
    for (const change of [
      { status: 'disita', effective_month: '2027-01' },
      { status: 'dihuni', effective_month: '2027-03' }
    ]) {
      const response = await app.request(`/api/households/${household.id}/status-changes`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify(change)
      });
      expect(response.status).toBe(201);
    }
    const payment = await app.request('/api/payments', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({
        household_id: household.id,
        paid_on: '2027-03-01',
        months_count: 1,
        method: 'transfer',
        account_id: 'bca'
      })
    });
    expect(payment.status).toBe(201);

    const response = await app.request('/api/reminders?date=2027-03-26', { headers: { cookie } });
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.households).toHaveLength(1);
    expect(body.households[0]).toMatchObject({
      household_id: household.id,
      arrears: [],
      running: { month: '2027-04', amount_sen: 20_000_000 },
      total_amount_sen: 20_000_000,
      transfer_amount_sen: 20_010_000
    });
    expect(body.households[0].message).toContain('iuran April 2027 Rp200.000');
    expect(body.households[0].message).not.toContain('Tunggakan:');

    close();
  });

  it('mencatat POST reminder/bukti, hanya reminder mempengaruhi last_reminded_at, dan batas warned_recently tujuh hari memakai waktu suntik', async () => {
    const database = createDatabase(':memory:');
    let now = new Date('2026-12-08T12:00:00.000Z');
    const app = createApp({ db: database.db, now: () => now });
    const cookie = await authedCookie(app);
    const household = await createHouseholdForPayment(app, cookie);

    const proof = await app.request(`/api/households/${household.id}/reminders`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ kind: 'bukti', message: 'Bukti pembayaran fiktif' })
    });
    expect(proof.status).toBe(201);

    let response = await app.request('/api/reminders?date=2026-12-08', { headers: { cookie } });
    let body = await response.json();
    expect(body.households[0].last_reminded_at).toBeNull();
    expect(body.households[0].warned_recently).toBe(false);

    const reminder = await app.request(`/api/households/${household.id}/reminders`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ kind: 'reminder', message: 'Pengingat fiktif' })
    });
    expect(reminder.status).toBe(201);
    expect(await reminder.json()).toEqual({ ok: true, created_at: '2026-12-08T12:00:00.000Z' });

    const rows = database.db.select().from(waReminders).all();
    expect(rows).toHaveLength(2);
    expect(rows.map((row) => row.kind).sort()).toEqual(['bukti', 'reminder']);
    expect(rows.find((row) => row.kind === 'reminder')).toMatchObject({
      householdId: household.id,
      message: 'Pengingat fiktif',
      createdAt: '2026-12-08T12:00:00.000Z'
    });

    response = await app.request('/api/reminders?date=2026-12-08', { headers: { cookie } });
    body = await response.json();
    expect(body.households[0].last_reminded_at).toBe('2026-12-08T12:00:00.000Z');
    expect(body.households[0].warned_recently).toBe(true);

    now = new Date('2026-12-15T11:59:59.000Z');
    response = await app.request('/api/reminders?date=2026-12-08', { headers: { cookie } });
    body = await response.json();
    expect(body.households[0].warned_recently).toBe(true);

    now = new Date('2026-12-15T12:00:00.000Z');
    response = await app.request('/api/reminders?date=2026-12-08', { headers: { cookie } });
    body = await response.json();
    expect(body.households[0].warned_recently).toBe(false);

    database.close();
  });

  it('menolak kind/message tidak valid dan menyertakan last_bank_import_at dari impor terakhir', async () => {
    const { app, db, close } = makeApp();
    const cookie = await authedCookie(app);
    const household = await createHouseholdForPayment(app, cookie);

    const badKind = await app.request(`/api/households/${household.id}/reminders`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ kind: 'terkirim', message: 'Pesan fiktif' })
    });
    expect(badKind.status).toBe(400);
    const emptyMessage = await app.request(`/api/households/${household.id}/reminders`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ kind: 'reminder', message: '' })
    });
    expect(emptyMessage.status).toBe(400);

    const user = db.select().from(users).all()[0];
    db.insert(bankImports).values({
      autoCount: 1,
      manualCount: 0,
      duplicateCount: 0,
      pendingCount: 0,
      discardedCount: 0,
      importedBy: user.id,
      createdAt: '2026-12-07T08:30:00.000Z'
    }).run();

    const response = await app.request('/api/reminders?date=2026-12-08', { headers: { cookie } });
    expect(response.status).toBe(200);
    expect((await response.json()).last_bank_import_at).toBe('2026-12-07T08:30:00.000Z');

    close();
  });

  it('memuat wa_phone pada serializer GET /api/payments', async () => {
    const { app, close } = makeApp();
    const cookie = await authedCookie(app);
    const household = await createHouseholdForPayment(app, cookie, { wa_phone: '081200000006' });
    const created = await app.request('/api/payments', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({
        household_id: household.id,
        paid_on: '2026-12-01',
        months_count: 1,
        method: 'transfer',
        account_id: 'bca'
      })
    });
    expect(created.status).toBe(201);

    const listed = await app.request('/api/payments', { headers: { cookie } });
    expect(listed.status).toBe(200);
    const rows = await listed.json();
    expect(rows[0].wa_phone).toBe('081200000006');

    close();
  });
});


describe('summary dues API', () => {
  const feeSen = 20_000_000;
  type TestDatabase = ReturnType<typeof createDatabase>['db'];

  function insertLedgerPayment(
    db: TestDatabase,
    householdId: number,
    paidOn: string,
    months: readonly string[],
    reversalOf: number | null = null
  ): number {
    const direction = reversalOf === null ? 1 : -1;
    const payment = db.insert(payments).values({
      householdId,
      paidOn,
      monthsCount: months.length,
      amountSen: direction * months.length * feeSen,
      method: 'transfer',
      accountId: 'bca',
      entryKind: reversalOf === null ? 'normal' : 'reversal',
      reversesPaymentId: reversalOf,
      idempotencyKey: null,
      recordedBy: 1,
      createdAt: `${paidOn}T08:00:00.000Z`
    }).returning().get();
    months.forEach((billMonth) => {
      db.insert(paymentAllocations).values({
        paymentId: payment.id,
        billMonth,
        amountSen: direction * feeSen,
        isOpeningArrears: false
      }).run();
    });
    return payment.id;
  }

  async function getSummary(app: ReturnType<typeof createApp>, cookie: string, date: string) {
    const response = await app.request(`/api/summary/dues?date=${date}`, { headers: { cookie } });
    expect(response.status).toBe(200);
    return response.json();
  }

  it('memerlukan autentikasi, menolak tanggal kalender tidak nyata, dan mempunyai state no_cycle tanpa rumah', async () => {
    const { app, close } = makeApp();
    const unauthorized = await app.request('/api/summary/dues?date=2026-12-04');
    expect(unauthorized.status).toBe(401);
    const cookie = await authedCookie(app);

    for (const date of ['bukan-tanggal', '2026-02-31', '2026-13-01']) {
      const response = await app.request(`/api/summary/dues?date=${date}`, { headers: { cookie } });
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: 'Tanggal harus memakai format YYYY-MM-DD yang valid.' });
    }

    const empty = await getSummary(app, cookie, '2026-12-04');
    expect(empty).toEqual({
      date: '2026-12-04',
      book_month: '2026-12',
      household_count: 0,
      billed_month: null,
      due_date: null,
      cycle_status: 'no_cycle',
      billed_count: 0,
      paid_count: 0,
      running_count: 0,
      running_amount_sen: 0,
      arrears_households: 0,
      arrears_amount_sen: 0,
      coverage_ratio: 0,
      top_arrears: []
    });

    close();
  });

  it('merekonsiliasi fixture handoff 4 Des, mempertahankan 5 Des, dan memindahkan sisa tagihan ke tunggakan pada 6 Des', async () => {
    const { app, db, close } = makeApp();
    const cookie = await authedCookie(app);
    const ids: number[] = [];
    for (let number = 1; number <= 44; number += 1) {
      const household = await createHouseholdForPayment(app, cookie, {
        house_number: number,
        house_letter: '',
        head_name: `Kepala Fiktif ${number}`,
        billing_start_month: '2026-09',
        opening_arrears_months: 0
      });
      ids.push(household.id);
    }

    ids.forEach((householdId, index) => {
      if (index < 36) {
        insertLedgerPayment(db, householdId, '2026-09-01', ['2026-09', '2026-10', '2026-11', '2026-12']);
      } else if (index < 39) {
        insertLedgerPayment(db, householdId, '2026-09-01', ['2026-09', '2026-10', '2026-11']);
      } else if (index < 41) {
      } else {
        insertLedgerPayment(db, householdId, '2026-09-01', ['2026-09']);
      }
    });

    for (const date of ['2026-12-04', '2026-12-05']) {
      const body = await getSummary(app, cookie, date);
      expect(body).toMatchObject({
        date,
        household_count: 44,
        billed_month: '2026-12',
        due_date: '2026-12-05',
        cycle_status: 'open',
        billed_count: 44,
        paid_count: 36,
        running_count: 8,
        running_amount_sen: 160_000_000,
        arrears_households: 5,
        arrears_amount_sen: 240_000_000,
        coverage_ratio: 36 / 44
      });
      expect(body.top_arrears.map((row: { label: string }) => row.label)).toEqual(['40', '41', '42']);
      expect(body.top_arrears.map((row: { total_amount_sen: number }) => row.total_amount_sen)).toEqual([
        60_000_000,
        60_000_000,
        40_000_000
      ]);
      expect(JSON.stringify(body)).not.toContain('Kepala Fiktif');
      expect(JSON.stringify(body)).not.toContain('head_name');
      expect(JSON.stringify(body)).not.toContain('wa_phone');
    }

    const passed = await getSummary(app, cookie, '2026-12-06');
    expect(passed).toMatchObject({
      billed_month: '2026-12',
      cycle_status: 'due_passed',
      billed_count: 44,
      paid_count: 36,
      running_count: 0,
      running_amount_sen: 0,
      arrears_households: 8,
      arrears_amount_sen: 400_000_000
    });

    close();
  });

  it('memakai tanggal buka dan jatuh tempo non-default dari pengaturan', async () => {
    const { app, db, close } = makeApp();
    const cookie = await authedCookie(app);
    const update = await app.request('/api/settings', {
      method: 'PUT',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ billing_open_day: 20, due_day: 3 })
    });
    expect(update.status).toBe(200);
    const household = await createHouseholdForPayment(app, cookie, { house_number: 7, house_letter: '' });
    insertLedgerPayment(db, household.id, '2026-09-01', ['2026-09', '2026-10', '2026-11']);

    expect((await getSummary(app, cookie, '2026-11-19'))).toMatchObject({
      billed_month: '2026-11',
      cycle_status: 'due_passed',
      paid_count: 1,
      running_count: 0
    });
    for (const date of ['2026-11-20', '2026-12-03']) {
      expect((await getSummary(app, cookie, date))).toMatchObject({
        billed_month: '2026-12',
        cycle_status: 'open',
        paid_count: 0,
        running_count: 1
      });
    }
    expect((await getSummary(app, cookie, '2026-12-04'))).toMatchObject({
      billed_month: '2026-12',
      cycle_status: 'due_passed',
      running_count: 0,
      arrears_households: 1
    });

    close();
  });

  it('membedakan rumah kosong, disita efektif bulan berjalan, dan mulai tagihan masa depan', async () => {
    const { app, db, close } = makeApp();
    const cookie = await authedCookie(app);
    const vacant = await createHouseholdForPayment(app, cookie, { house_number: 10, house_letter: '' });
    const seized = await createHouseholdForPayment(app, cookie, { house_number: 11, house_letter: '' });
    const future = await createHouseholdForPayment(app, cookie, {
      house_number: 12,
      house_letter: '',
      billing_start_month: '2027-01'
    });
    const normal = await createHouseholdForPayment(app, cookie, { house_number: 13, house_letter: '' });
    for (const [household, status] of [[vacant, 'kosong'], [seized, 'disita']] as const) {
      const response = await app.request(`/api/households/${household.id}/status-changes`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify({ status, effective_month: status === 'disita' ? '2026-12' : '2026-09' })
      });
      expect(response.status).toBe(201);
    }
    insertLedgerPayment(db, vacant.id, '2026-09-01', ['2026-09', '2026-10', '2026-11']);
    insertLedgerPayment(db, seized.id, '2026-09-01', ['2026-09', '2026-10', '2026-11']);
    insertLedgerPayment(db, normal.id, '2026-09-01', ['2026-09', '2026-10', '2026-11', '2026-12']);

    const body = await getSummary(app, cookie, '2026-12-04');
    expect(body).toMatchObject({
      household_count: 4,
      billed_count: 2,
      paid_count: 1,
      running_count: 1,
      running_amount_sen: feeSen,
      arrears_households: 0,
      coverage_ratio: 0.5
    });
    expect(future.billing_start_month).toBe('2027-01');

    close();
  });

  it('memakai tanggal transaksi sehingga reversal sesudah tanggal posisi tidak mengubah snapshot lampau', async () => {
    const { app, db, close } = makeApp();
    const cookie = await authedCookie(app);
    const household = await createHouseholdForPayment(app, cookie, { house_number: 20, house_letter: '' });
    insertLedgerPayment(db, household.id, '2026-09-01', ['2026-09', '2026-10', '2026-11']);
    const originalId = insertLedgerPayment(db, household.id, '2026-12-02', ['2026-12']);
    insertLedgerPayment(db, household.id, '2026-12-04', ['2026-12'], originalId);

    expect((await getSummary(app, cookie, '2026-12-03'))).toMatchObject({
      cycle_status: 'open',
      paid_count: 1,
      running_count: 0,
      arrears_households: 0
    });
    expect((await getSummary(app, cookie, '2026-12-04'))).toMatchObject({
      cycle_status: 'open',
      paid_count: 0,
      running_count: 1,
      running_amount_sen: feeSen
    });

    close();
  });

  it('tidak menghitung pembayaran bertanggal setelah tanggal posisi', async () => {
    const { app, db, close } = makeApp();
    const cookie = await authedCookie(app);
    const household = await createHouseholdForPayment(app, cookie, { house_number: 21, house_letter: '' });
    insertLedgerPayment(db, household.id, '2026-09-01', ['2026-09', '2026-10', '2026-11']);
    insertLedgerPayment(db, household.id, '2026-12-05', ['2026-12']);

    expect((await getSummary(app, cookie, '2026-12-04'))).toMatchObject({ paid_count: 0, running_count: 1 });
    expect((await getSummary(app, cookie, '2026-12-05'))).toMatchObject({ paid_count: 1, running_count: 0 });

    close();
  });

  it('menjaga siklus open saat semua lunas sebelum tempo dan due_passed sesudahnya', async () => {
    const { app, db, close } = makeApp();
    const cookie = await authedCookie(app);
    const household = await createHouseholdForPayment(app, cookie, { house_number: 22, house_letter: '' });
    insertLedgerPayment(db, household.id, '2026-09-01', ['2026-09', '2026-10', '2026-11', '2026-12']);

    expect((await getSummary(app, cookie, '2026-12-04'))).toMatchObject({
      cycle_status: 'open',
      billed_count: 1,
      paid_count: 1,
      running_count: 0,
      running_amount_sen: 0,
      coverage_ratio: 1
    });
    expect((await getSummary(app, cookie, '2026-12-06'))).toMatchObject({
      cycle_status: 'due_passed',
      paid_count: 1,
      running_count: 0,
      arrears_households: 0,
      coverage_ratio: 1
    });

    close();
  });

  it('mempertahankan siklus kalender saat seluruh rumah yang sudah mulai ditagih sedang disita', async () => {
    const { app, close } = makeApp();
    const cookie = await authedCookie(app);
    const seized = await createHouseholdForPayment(app, cookie, { house_number: 31, house_letter: '' });
    const response = await app.request(`/api/households/${seized.id}/status-changes`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ status: 'disita', effective_month: '2026-12' })
    });
    expect(response.status).toBe(201);

    expect((await getSummary(app, cookie, '2026-12-04'))).toMatchObject({
      household_count: 1,
      billed_month: '2026-12',
      cycle_status: 'open',
      billed_count: 0,
      coverage_ratio: 0
    });
    expect((await getSummary(app, cookie, '2026-12-06'))).toMatchObject({
      billed_month: '2026-12',
      cycle_status: 'due_passed',
      billed_count: 0,
      arrears_households: 0
    });

    close();
  });

  it('mengembalikan no_cycle saat seluruh rumah belum mulai ditagih', async () => {
    const { app, close } = makeApp();
    const cookie = await authedCookie(app);
    await createHouseholdForPayment(app, cookie, {
      house_number: 30,
      house_letter: '',
      billing_start_month: '2027-01'
    });

    expect((await getSummary(app, cookie, '2026-12-04'))).toMatchObject({
      household_count: 1,
      billed_month: null,
      due_date: null,
      cycle_status: 'no_cycle',
      billed_count: 0,
      coverage_ratio: 0
    });

    close();
  });
});


describe('household monthly history API', () => {
  it('hanya membacakan riwayat rekap untuk pengguna terautentikasi dengan no-store dan tanpa field keuangan/provenance', async () => {
    const { app, db, close } = makeApp();
    const cookie = await authedCookie(app);
    const household = await createHouseholdForPayment(app, cookie);
    const financialOutputs = async () => {
      const getJson = async (path: string) => (await app.request(path, { headers: { cookie } })).json();
      const [arrears, dues, cash] = await Promise.all([
        getJson('/api/arrears?date=2026-12-10'),
        getJson('/api/summary/dues?date=2026-12-10'),
        getJson('/api/summary/cash')
      ]);
      return { arrears, dues, cash };
    };
    const beforeHistory = await financialOutputs();
    db.insert(householdImportBatches).values({
      id: 'batch-api-sintetis',
      contractVersion: 2,
      inputFingerprint: 'a'.repeat(64),
      targetFingerprint: 'b'.repeat(64),
      resultFingerprint: 'c'.repeat(64),
      manifestSha256: 'd'.repeat(64),
      payloadHash: 'e'.repeat(64),
      operatorLabel: 'operator-sintetis',
      insertedCount: 4,
      excludedCount: 0,
      createdAt: '2026-12-01T00:00:00.000Z'
    }).run();
    for (const [billMonth, semanticStatus] of [
      ['2026-08', 'paid_historical'],
      ['2026-09', 'unpaid'],
      ['2026-10', 'vacant_not_billed'],
      ['2026-11', 'pre_occupancy_not_billed']
    ] as const) {
      db.insert(householdMonthlyHistory).values({
        householdId: household.id,
        billMonth,
        semanticStatus,
        batchId: 'batch-api-sintetis',
        provenanceRef: `evidence-${billMonth}`,
        createdAt: '2026-12-01T00:00:00.000Z'
      }).run();
    }

    const unauthenticated = await app.request(`/api/households/${household.id}/history`);
    expect(unauthenticated.status).toBe(401);
    const invalid = await app.request('/api/households/bukan-angka/history', { headers: { cookie } });
    expect(invalid.status).toBe(404);
    expect(await invalid.json()).toEqual({ error: 'Kavling tidak ditemukan.' });

    expect(await financialOutputs()).toEqual(beforeHistory);

    const response = await app.request(`/api/households/${household.id}/history`, { headers: { cookie } });
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const body = await response.json();
    expect(body).toEqual({
      household_id: household.id,
      label: 'riwayat dari rekap, bukan kas',
      history: [
        { bill_month: '2026-08', semantic_status: 'paid_historical' },
        { bill_month: '2026-09', semantic_status: 'unpaid' },
        { bill_month: '2026-10', semantic_status: 'vacant_not_billed' },
        { bill_month: '2026-11', semantic_status: 'pre_occupancy_not_billed' }
      ]
    });
    expect(JSON.stringify(body)).not.toContain('amount');
    expect(JSON.stringify(body)).not.toContain('evidence-');
    expect(JSON.stringify(body)).not.toContain('batch-api');

    const removed = await app.request(`/api/households/${household.id}`, { method: 'DELETE', headers: { cookie } });
    expect(removed.status).toBe(400);
    expect(await removed.json()).toEqual({ error: 'Kavling yang sudah memiliki riwayat rekap tidak dapat dihapus.' });
    close();
  });

  it('membedakan ketiadaan riwayat dari status unpaid', async () => {
    const { app, close } = makeApp();
    const cookie = await authedCookie(app);
    const household = await createHouseholdForPayment(app, cookie);
    const response = await app.request(`/api/households/${household.id}/history`, { headers: { cookie } });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ household_id: household.id, label: 'riwayat dari rekap, bukan kas', history: [] });
    close();
  });
});
