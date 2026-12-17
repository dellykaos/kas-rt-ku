import { describe, expect, it, vi, afterEach } from 'vitest';
import argon2 from 'argon2';
import { createApp } from './app.js';
import { createDatabase } from './db/index.js';
import { eq } from 'drizzle-orm';
import { sessions, settings, users } from './db/schema.js';

const oldPassphrase = 'passphrase-rt-1';
const newPassphrase = 'passphrase-rt-2';
const changeHeader = { 'x-kasrt-request': 'change-passphrase' };

function makeApp() {
  const database = createDatabase(':memory:');
  return { app: createApp({ db: database.db }), ...database };
}

function extractSessionCookie(response: Response): string {
  const setCookie = response.headers.get('set-cookie') ?? '';
  return setCookie.split(';')[0];
}

async function setupUser(app: ReturnType<typeof createApp>, passphrase = oldPassphrase) {
  const setup = await app.request('/api/auth/setup', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ passphrase })
  });
  expect(setup.status).toBe(200);
  return extractSessionCookie(setup);
}

async function login(app: ReturnType<typeof createApp>, passphrase: string, username = 'bendahara') {
  return app.request('/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username, passphrase })
  });
}

function changePassphrase(
  app: ReturnType<typeof createApp>,
  cookie: string | null,
  body: Record<string, unknown> = { currentPassphrase: oldPassphrase, newPassphrase },
  headers: Record<string, string> = {}
) {
  const requestHeaders: Record<string, string> = {
    'content-type': 'application/json',
    ...changeHeader,
    ...headers
  };
  if (cookie) {
    requestHeaders.cookie = cookie;
  }
  return app.request('/api/auth/change-passphrase', {
    method: 'POST',
    headers: requestHeaders,
    body: JSON.stringify(body)
  });
}

async function sessionStatus(app: ReturnType<typeof createApp>, cookie: string) {
  const response = await app.request('/api/auth/session', { headers: { cookie } });
  return response.status;
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('ganti passphrase bendahara', () => {
  it('merotasi hash dan sesi secara atomik: sesi lama mati, sesi baru aktif, passphrase lama ditolak', async () => {
    const { app, db, close } = makeApp();
    const cookieA = await setupUser(app);
    const loginB = await login(app, oldPassphrase);
    expect(loginB.status).toBe(200);
    const cookieB = extractSessionCookie(loginB);
    const oldHash = db.select().from(users).get()?.passphraseHash;

    const changed = await changePassphrase(app, cookieA);
    expect(changed.status).toBe(200);
    expect(await changed.json()).toEqual({ ok: true });
    expect(changed.headers.get('cache-control')).toBe('no-store');
    const cookieC = extractSessionCookie(changed);
    expect(cookieC).toMatch(/^kasrt_session=/);
    expect(cookieC).not.toBe(cookieA);

    expect(await sessionStatus(app, cookieA)).toBe(401);
    expect(await sessionStatus(app, cookieB)).toBe(401);
    expect(await sessionStatus(app, cookieC)).toBe(200);

    const rotatedHash = db.select().from(users).get()?.passphraseHash;
    expect(rotatedHash).toBeTruthy();
    expect(rotatedHash).not.toBe(oldHash);
    expect(rotatedHash).toContain('$argon2id$');

    const oldLogin = await login(app, oldPassphrase);
    expect(oldLogin.status).toBe(401);
    const newLogin = await login(app, newPassphrase);
    expect(newLogin.status).toBe(200);

    close();
  }, 20000);

  it('hanya mencabut sesi user yang mengganti passphrase; sesi dan login Bendahara tidak tersentuh', async () => {
    const { app, db, close } = makeApp();
    const bendaharaCookie = await setupUser(app);
    const rtOldPassphrase = 'passphrase-rt-fiktif-lama';
    const rtNewPassphrase = 'passphrase-rt-fiktif-baru';
    const rtHash = await argon2.hash(rtOldPassphrase, { type: argon2.argon2id });
    db.insert(users).values({
      username: 'rt.fiktif',
      passphraseHash: rtHash,
      displayName: 'RT Fiktif',
      role: 'rt',
      isActive: true,
      authVersion: 1,
      createdAt: new Date().toISOString()
    }).run();
    const rtLogin = await login(app, rtOldPassphrase, 'rt.fiktif');
    expect(rtLogin.status).toBe(200);
    const rtOldCookie = extractSessionCookie(rtLogin);

    const changed = await changePassphrase(app, rtOldCookie, {
      currentPassphrase: rtOldPassphrase,
      newPassphrase: rtNewPassphrase
    });
    expect(changed.status).toBe(200);
    const rtNewCookie = extractSessionCookie(changed);

    expect(await sessionStatus(app, rtOldCookie)).toBe(401);
    expect(await sessionStatus(app, rtNewCookie)).toBe(200);
    expect(await sessionStatus(app, bendaharaCookie)).toBe(200);
    const bendaharaLogin = await login(app, oldPassphrase);
    expect(bendaharaLogin.status).toBe(200);

    close();
  }, 20000);

  it('menolak passphrase saat ini yang salah dengan 400 field current tanpa mengubah hash atau sesi', async () => {
    const { app, db, close } = makeApp();
    const cookieA = await setupUser(app);
    const loginB = await login(app, oldPassphrase);
    const cookieB = extractSessionCookie(loginB);
    const hashBefore = db.select().from(users).get()?.passphraseHash;
    const sessionsBefore = db.select().from(sessions).all().map((row) => row.tokenHash).sort();

    const rejected = await changePassphrase(app, cookieA, {
      currentPassphrase: 'salah-total',
      newPassphrase
    });
    expect(rejected.status).toBe(400);
    expect(await rejected.json()).toEqual({ error: 'Passphrase saat ini salah.', field: 'current' });
    expect(rejected.headers.get('cache-control')).toBe('no-store');
    expect(rejected.headers.get('set-cookie')).toBeNull();

    expect(db.select().from(users).get()?.passphraseHash).toBe(hashBefore);
    expect(db.select().from(sessions).all().map((row) => row.tokenHash).sort()).toEqual(sessionsBefore);
    expect(await sessionStatus(app, cookieB)).toBe(200);
    const stillValidLogin = await login(app, oldPassphrase);
    expect(stillValidLogin.status).toBe(200);

    close();
  }, 20000);

  it('memvalidasi passphrase baru pada field new dan menjalankan cek sama-setelah-verifikasi', async () => {
    const { app, close } = makeApp();
    const cookie = await setupUser(app);

    const short = await changePassphrase(app, cookie, {
      currentPassphrase: oldPassphrase,
      newPassphrase: 'pendek'
    });
    expect(short.status).toBe(400);
    expect(await short.json()).toEqual({ error: 'Passphrase minimal 8 karakter.', field: 'new' });

    const same = await changePassphrase(app, cookie, {
      currentPassphrase: oldPassphrase,
      newPassphrase: oldPassphrase
    });
    expect(same.status).toBe(400);
    expect(await same.json()).toEqual({ error: 'Passphrase baru harus berbeda dari yang sekarang.', field: 'new' });

    const wrongCurrentWithOldAsNew = await changePassphrase(app, cookie, {
      currentPassphrase: 'salah-total',
      newPassphrase: oldPassphrase
    });
    expect(wrongCurrentWithOldAsNew.status).toBe(400);
    expect(await wrongCurrentWithOldAsNew.json()).toEqual({ error: 'Passphrase saat ini salah.', field: 'current' });

    close();
  }, 20000);

  it('menolak body tidak valid dengan 400 tanpa field dan tanpa mengulang input', async () => {
    const { app, close } = makeApp();
    const cookie = await setupUser(app);

    for (const body of [
      {},
      { currentPassphrase: oldPassphrase },
      { currentPassphrase: 123, newPassphrase }
    ]) {
      const response = await changePassphrase(app, cookie, body);
      expect(response.status).toBe(400);
      const json = await response.json() as { error?: string; field?: string };
      expect(json.error).toBe('Body harus berisi currentPassphrase dan newPassphrase sebagai string.');
      expect(json.field).toBeUndefined();
      expect(json.error).not.toContain(oldPassphrase);
    }

    close();
  }, 20000);

  it('membatasi percobaan keenam dengan 429 di bucket ganti passphrase yang terpisah dari login', async () => {
    const { app, close } = makeApp();
    const cookie = await setupUser(app);

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const response = await changePassphrase(app, cookie, {
        currentPassphrase: 'salah-total',
        newPassphrase
      });
      expect(response.status).toBe(400);
    }

    const sixthEvenWhenCorrect = await changePassphrase(app, cookie);
    expect(sixthEvenWhenCorrect.status).toBe(429);
    expect(await sixthEvenWhenCorrect.json()).toEqual({ error: 'Terlalu banyak percobaan ganti passphrase. Coba lagi satu menit kemudian.' });
    expect(sixthEvenWhenCorrect.headers.get('cache-control')).toBe('no-store');

    const loginNotLimitedByPassphraseBucket = await login(app, oldPassphrase);
    expect(loginNotLimitedByPassphraseBucket.status).toBe(200);

    vi.useFakeTimers();
    vi.setSystemTime(Date.now() + 61_000);
    const recovered = await changePassphrase(app, cookie);
    expect(recovered.status).toBe(200);

    close();
  }, 20000);

  it('bucket login tidak mempengaruhi bucket ganti passphrase', async () => {
    const { app, close } = makeApp();
    const cookie = await setupUser(app);

    for (let attempt = 0; attempt < 3; attempt += 1) {
      const response = await login(app, 'salah-total');
      expect(response.status).toBe(401);
    }
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const response = await changePassphrase(app, cookie, {
        currentPassphrase: 'salah-total',
        newPassphrase
      });
      expect(response.status).toBe(400);
    }

    const stillAllowed = await changePassphrase(app, cookie);
    expect(stillAllowed.status).toBe(200);

    close();
  }, 20000);

  it('menolak request tanpa sesi atau dengan sesi tidak valid sebagai 401 no-store', async () => {
    const { app, close } = makeApp();
    await setupUser(app);

    const anonymous = await changePassphrase(app, null);
    expect(anonymous.status).toBe(401);
    expect(await anonymous.json()).toEqual({ error: 'Sesi tidak valid. Silakan masuk kembali.' });
    expect(anonymous.headers.get('cache-control')).toBe('no-store');

    const forged = await changePassphrase(app, 'kasrt_session=token-fiktif');
    expect(forged.status).toBe(401);
    expect(forged.headers.get('cache-control')).toBe('no-store');

    close();
  }, 20000);

  it('menolak mode demo dengan 403 sebelum mengonsumsi limiter', async () => {
    const { app, db, close } = makeApp();
    const cookie = await setupUser(app);
    db.insert(settings).values({ key: 'demo_mode', value: '1' }).run();

    for (let attempt = 0; attempt < 6; attempt += 1) {
      const response = await changePassphrase(app, cookie);
      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({ error: 'Ganti passphrase tidak tersedia di mode demo.' });
      expect(response.headers.get('cache-control')).toBe('no-store');
    }

    db.update(settings).set({ value: '0' }).where(eq(settings.key, 'demo_mode')).run();
    const afterDemoOff = await changePassphrase(app, cookie);
    expect(afterDemoOff.status).toBe(200);

    close();
  }, 20000);

  it('menolak CSRF/simple request dan media type non-JSON tanpa membuka preflight CORS', async () => {
    const { app, close } = makeApp();
    const cookie = await setupUser(app);

    const withoutHeader = await changePassphrase(app, cookie, undefined, { 'x-kasrt-request': '' });
    expect(withoutHeader.status).toBe(403);
    expect(await withoutHeader.json()).toEqual({ error: 'Permintaan tidak diizinkan.' });
    expect(withoutHeader.headers.get('cache-control')).toBe('no-store');

    const crossSite = await changePassphrase(app, cookie, undefined, { 'sec-fetch-site': 'cross-site' });
    expect(crossSite.status).toBe(403);
    expect(await crossSite.json()).toEqual({ error: 'Permintaan tidak diizinkan.' });

    const sameSiteSimpleForm = await app.request('/api/auth/change-passphrase', {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/x-www-form-urlencoded', 'sec-fetch-site': 'same-site' },
      body: 'currentPassphrase=x'
    });
    expect(sameSiteSimpleForm.status).toBe(403);
    expect(await sameSiteSimpleForm.json()).toEqual({ error: 'Permintaan tidak diizinkan.' });

    for (const contentType of ['text/plain', 'application/x-www-form-urlencoded']) {
      const nonJson = await app.request('/api/auth/change-passphrase', {
        method: 'POST',
        headers: { cookie, 'content-type': contentType, ...changeHeader },
        body: 'currentPassphrase=x'
      });
      expect(nonJson.status).toBe(415);
      expect(await nonJson.json()).toEqual({ error: 'Format permintaan tidak didukung.' });
      expect(nonJson.headers.get('cache-control')).toBe('no-store');
    }

    const preflight = await app.request('/api/auth/change-passphrase', {
      method: 'OPTIONS',
      headers: {
        origin: 'https://contoh-asing.invalid',
        'access-control-request-method': 'POST',
        'access-control-request-headers': 'content-type,x-kasrt-request'
      }
    });
    expect(preflight.headers.get('access-control-allow-origin')).toBeNull();
    expect(preflight.headers.get('access-control-allow-headers')).toBeNull();

    close();
  }, 20000);

  it('melakukan rollback hash dan seluruh sesi bila delete sesi gagal', async () => {
    const { app, db, sqlite, close } = makeApp();
    const cookieA = await setupUser(app);
    const loginB = await login(app, oldPassphrase);
    const cookieB = extractSessionCookie(loginB);
    const hashBefore = db.select().from(users).get()?.passphraseHash;
    const sessionsBefore = db.select().from(sessions).all().map((row) => row.tokenHash).sort();

    sqlite.exec(`CREATE TRIGGER fail_session_delete BEFORE DELETE ON sessions BEGIN SELECT RAISE(ABORT, 'delete failed'); END;`);
    const response = await changePassphrase(app, cookieA);
    expect(response.status).toBe(500);
    const body = await response.json() as { error?: string };
    expect(body.error).toBe('Passphrase tidak dapat diganti. Coba lagi.');
    expect(body.error).not.toContain(oldPassphrase);
    expect(body.error).not.toContain(newPassphrase);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('set-cookie')).toBeNull();

    expect(db.select().from(users).get()?.passphraseHash).toBe(hashBefore);
    expect(db.select().from(sessions).all().map((row) => row.tokenHash).sort()).toEqual(sessionsBefore);
    expect(await sessionStatus(app, cookieB)).toBe(200);

    close();
  }, 20000);

  it('melakukan rollback hash dan penghapusan sesi bila insert sesi baru gagal', async () => {
    const { app, db, sqlite, close } = makeApp();
    const cookieA = await setupUser(app);
    const loginB = await login(app, oldPassphrase);
    const cookieB = extractSessionCookie(loginB);
    const hashBefore = db.select().from(users).get()?.passphraseHash;
    const sessionsBefore = db.select().from(sessions).all().map((row) => row.tokenHash).sort();

    sqlite.exec(`CREATE TRIGGER fail_session_insert BEFORE INSERT ON sessions BEGIN SELECT RAISE(ABORT, 'insert failed'); END;`);
    const response = await changePassphrase(app, cookieA);
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: 'Passphrase tidak dapat diganti. Coba lagi.' });
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('set-cookie')).toBeNull();

    expect(db.select().from(users).get()?.passphraseHash).toBe(hashBefore);
    expect(db.select().from(sessions).all().map((row) => row.tokenHash).sort()).toEqual(sessionsBefore);
    expect(await sessionStatus(app, cookieB)).toBe(200);

    close();
  }, 20000);

  it('hanya membiarkan satu dari dua rotasi bersamaan berhasil; sisanya kehilangan sesi', async () => {
    const { app, db, close } = makeApp();
    const cookie = await setupUser(app);
    const mutableArgon2 = argon2 as unknown as { hash: (password: string, options?: unknown) => Promise<string> };
    const originalHash = mutableArgon2.hash;
    let started = 0;
    let release!: () => void;
    let bothStarted!: () => void;
    const startedTwice = new Promise<void>((resolve) => { bothStarted = resolve; });
    const gate = new Promise<void>((resolve) => { release = resolve; });
    mutableArgon2.hash = async (password: string, options?: unknown) => {
      started += 1;
      if (started === 2) {
        bothStarted();
      }
      await gate;
      return originalHash(password, options);
    };

    try {
      const responsesPromise = Promise.all([changePassphrase(app, cookie), changePassphrase(app, cookie)]);
      const barrier = await Promise.race([
        startedTwice.then(() => 'started' as const),
        responsesPromise.then(() => 'completed' as const)
      ]);
      if (barrier === 'started') {
        release();
      }
      const [firstResponse, secondResponse] = await responsesPromise;
      expect([firstResponse.status, secondResponse.status].sort()).toEqual([200, 401]);
      const revoked = firstResponse.status === 401 ? firstResponse : secondResponse;
      expect(await revoked.json()).toEqual({ error: 'Sesi tidak valid. Silakan masuk kembali.' });
      expect(db.select().from(sessions).all()).toHaveLength(1);
      const loginNew = await login(app, newPassphrase);
      expect(loginNew.status).toBe(200);
    } finally {
      mutableArgon2.hash = originalHash;
      release();
      close();
    }
  }, 20000);

  it('mengembalikan 409 bila hash berubah selama operasi tetapi sesi masih valid', async () => {
    const { app, db, close } = makeApp();
    const cookie = await setupUser(app);
    const mutableArgon2 = argon2 as unknown as { hash: (password: string, options?: unknown) => Promise<string> };
    const originalHash = mutableArgon2.hash;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let hashStarted!: () => void;
    const hashing = new Promise<void>((resolve) => { hashStarted = resolve; });
    mutableArgon2.hash = async (password: string, options?: unknown) => {
      hashStarted();
      await gate;
      return originalHash(password, options);
    };

    try {
      const responsePromise = changePassphrase(app, cookie);
      await hashing;
      db.update(users).set({ passphraseHash: 'hash-diganti-operator' }).run();
      release();
      const response = await responsePromise;
      expect(response.status).toBe(409);
      expect(await response.json()).toEqual({ error: 'Passphrase sedang diubah di perangkat lain. Muat ulang lalu coba lagi.' });
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(response.headers.get('set-cookie')).toBeNull();
      expect(await sessionStatus(app, cookie)).toBe(200);
      expect(db.select().from(sessions).all()).toHaveLength(1);
    } finally {
      mutableArgon2.hash = originalHash;
      release();
      close();
    }
  }, 20000);

  it('menolak login lama yang verifikasinya melintasi commit rotasi', async () => {
    const { app, db, close } = makeApp();
    const cookieA = await setupUser(app);
    const mutableArgon2 = argon2 as unknown as { verify: (hash: string, password: string) => Promise<boolean> };
    const originalVerify = mutableArgon2.verify;
    let firstVerify = true;
    let releaseLogin!: () => void;
    let loginVerifyStarted!: () => void;
    const loginStarted = new Promise<void>((resolve) => { loginVerifyStarted = resolve; });
    const holdLogin = new Promise<void>((resolve) => { releaseLogin = resolve; });

    mutableArgon2.verify = async (hash: string, password: string) => {
      if (firstVerify && password === oldPassphrase) {
        firstVerify = false;
        loginVerifyStarted();
        await holdLogin;
      }
      return originalVerify(hash, password);
    };

    try {
      const oldLoginInFlight = login(app, oldPassphrase);
      await loginStarted;
      const changed = await changePassphrase(app, cookieA);
      expect(changed.status).toBe(200);
      releaseLogin();
      const oldLogin = await oldLoginInFlight;
      expect(oldLogin.status).toBe(401);
      expect(await oldLogin.json()).toEqual({ error: 'Username atau passphrase salah.' });
      expect(oldLogin.headers.get('set-cookie')).toBeNull();
      expect(db.select().from(sessions).all()).toHaveLength(1);
    } finally {
      mutableArgon2.verify = originalVerify;
      releaseLogin();
      close();
    }
  }, 20000);
});
