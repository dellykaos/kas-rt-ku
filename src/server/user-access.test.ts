import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { createApp } from './app.js';
import { createDatabase } from './db/index.js';
import { sessions, users } from './db/schema.js';
import { duplicatePolicyKeys, routePolicies, policyCoversRoute } from './auth/access-policy.js';

const passphrase = 'passphrase-rt-1';
const userHeader = { 'x-kasrt-request': 'users' };

function makeApp() {
  const database = createDatabase(':memory:');
  return { app: createApp({ db: database.db }), ...database };
}

function cookieFrom(response: Response): string {
  return (response.headers.get('set-cookie') ?? '').split(';')[0];
}

async function setup(app: ReturnType<typeof createApp>) {
  const response = await app.request('/api/auth/setup', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ passphrase })
  });
  expect(response.status).toBe(200);
  return cookieFrom(response);
}

async function login(app: ReturnType<typeof createApp>, username: string, secret = passphrase) {
  return app.request('/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username, passphrase: secret })
  });
}

function insertUser(db: ReturnType<typeof createDatabase>['db'], username: string, role: 'bendahara' | 'rt' | 'viewer', isActive = true) {
  const hash = db.select().from(users).get()?.passphraseHash;
  if (!hash) throw new Error('hash fixture tidak ada');
  return db.insert(users).values({
    username,
    passphraseHash: hash,
    displayName: `Nama ${username}`,
    role,
    isActive,
    authVersion: 1,
    createdAt: new Date().toISOString()
  }).returning().get();
}

async function loginInserted(app: ReturnType<typeof createApp>, username: string) {
  const response = await login(app, username);
  expect(response.status).toBe(200);
  return cookieFrom(response);
}

describe('inventaris policy route', () => {
  it('setiap route Hono non-middleware punya tepat satu policy eksplisit', () => {
    expect(duplicatePolicyKeys()).toEqual([]);
    const database = createDatabase(':memory:');
    const app = createApp({ db: database.db });
    const apiRoutes = (app as unknown as { routes: Array<{ method: string; path: string }> }).routes
      .filter((route) => route.method !== 'ALL');
    for (const route of apiRoutes) {
      const matches = routePolicies.filter((policy) => policyCoversRoute(policy, route.method, route.path));
      expect(matches, `${route.method} ${route.path}`).toHaveLength(1);
    }
    database.close();
  });
});

describe('login multi-user dan role session', () => {
  it('menormalkan username trim/case, membalas unknown dan salah passphrase identik, serta session membawa role aman', async () => {
    const { app, db, close } = makeApp();
    await setup(app);
    insertUser(db, 'viewer1', 'viewer');

    const normalized = await login(app, '  VIEWER1  ');
    expect(normalized.status).toBe(200);
    const cookie = cookieFrom(normalized);
    const session = await app.request('/api/auth/session', { headers: { cookie } });
    const sessionBody = await session.json();
    expect(sessionBody).toMatchObject({
      user: { username: 'viewer1', displayName: 'Nama viewer1', role: 'viewer', isActive: true }
    });
    expect(JSON.stringify(sessionBody)).not.toContain('passphraseHash');

    const unknown = await login(app, 'tidak-ada', 'salah-total');
    const wrong = await login(app, 'viewer1', 'salah-total');
    expect(unknown.status).toBe(401);
    expect(wrong.status).toBe(401);
    expect(await unknown.json()).toEqual(await wrong.json());

    db.update(users).set({ isActive: false }).where(eq(users.username, 'viewer1')).run();
    const inactiveSession = await app.request('/api/auth/session', { headers: { cookie } });
    expect(inactiveSession.status).toBe(401);
    close();
  });

  it('memisahkan throttle per username: lima kesalahan Viewer tidak mengunci Bendahara', async () => {
    const { app, db, close } = makeApp();
    const bendaharaCookie = await setup(app);
    expect(bendaharaCookie).toContain('kasrt_session=');
    insertUser(db, 'viewer1', 'viewer');
    for (let index = 0; index < 5; index += 1) {
      const wrong = await login(app, 'viewer1', 'salah-total');
      expect(wrong.status).toBe(401);
    }
    const locked = await login(app, 'viewer1');
    expect(locked.status).toBe(429);
    const bendahara = await login(app, 'bendahara');
    expect(bendahara.status).toBe(200);
    close();
  }, 15000);

  it('menahan seluruh login dari IP yang sama setelah 30 kegagalan agregat lintas username', async () => {
    const { app, db, close } = makeApp();
    await setup(app);
    for (let index = 0; index < 6; index += 1) {
      const user = insertUser(db, `korban${index + 1}`, 'viewer');
      db.update(users).set({ passphraseHash: 'hash-tidak-valid' }).where(eq(users.id, user.id)).run();
    }

    for (let round = 0; round < 5; round += 1) {
      for (let index = 0; index < 6; index += 1) {
        const wrong = await login(app, `korban${index + 1}`, 'salah-total');
        expect(wrong.status).toBe(401);
      }
    }

    const locked = await login(app, 'bendahara', passphrase);
    expect(locked.status).toBe(429);
    expect(await locked.json()).toEqual({ error: 'Terlalu banyak percobaan masuk. Coba lagi satu menit kemudian.' });
    close();
  }, 15000);
});

describe('API kelola user', () => {
  it('Bendahara membuat user valid, menolak duplikat case-insensitive, dan RT/Viewer 403', async () => {
    const { app, db, close } = makeApp();
    const cookie = await setup(app);
    insertUser(db, 'rt1', 'rt');
    insertUser(db, 'viewer1', 'viewer');
    const rtCookie = await loginInserted(app, 'rt1');
    const viewerCookie = await loginInserted(app, 'viewer1');

    const created = await app.request('/api/users', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie, ...userHeader },
      body: JSON.stringify({ username: ' Viewer.Baru ', displayName: ' Viewer Baru ', role: 'viewer', passphrase: 'passphrase-baru-1' })
    });
    expect(created.status).toBe(201);
    expect(await created.json()).toMatchObject({ user: { username: 'viewer.baru', displayName: 'Viewer Baru', role: 'viewer', isActive: true } });

    const duplicate = await app.request('/api/users', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie, ...userHeader },
      body: JSON.stringify({ username: 'VIEWER.BARU', displayName: 'Duplikat', role: 'viewer', passphrase: 'passphrase-baru-1' })
    });
    expect(duplicate.status).toBe(409);

    for (const forbiddenCookie of [rtCookie, viewerCookie]) {
      const list = await app.request('/api/users', { headers: { cookie: forbiddenCookie } });
      expect(list.status).toBe(403);
    }
    close();
  }, 20000);

  it('menolak mutasi user tanpa header CSRF kustom dan menjaga Bendahara aktif terakhir', async () => {
    const { app, close } = makeApp();
    const cookie = await setup(app);
    const noCsrf = await app.request('/api/users', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ username: 'viewer2', displayName: 'Viewer', role: 'viewer', passphrase: 'passphrase-baru-1' })
    });
    expect(noCsrf.status).toBe(403);

    const self = await app.request('/api/users/1', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', cookie, ...userHeader },
      body: JSON.stringify({ role: 'viewer' })
    });
    expect(self.status).toBe(409);
    expect(await self.json()).toEqual({ error: 'Minimal satu Bendahara aktif harus tersisa.' });
    close();
  });

  it('patch role/status menaikkan auth_version dan mencabut seluruh sesi target', async () => {
    const { app, db, close } = makeApp();
    const bendaharaCookie = await setup(app);
    const target = insertUser(db, 'viewer1', 'viewer');
    const targetCookie = await loginInserted(app, 'viewer1');
    expect(db.select().from(sessions).all().length).toBeGreaterThan(0);

    const patched = await app.request(`/api/users/${target.id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', cookie: bendaharaCookie, ...userHeader },
      body: JSON.stringify({ role: 'rt', isActive: false })
    });
    expect(patched.status).toBe(200);
    const body = await patched.json();
    expect(body.user).toMatchObject({ role: 'rt', isActive: false });
    expect(db.select().from(users).all().find((row) => row.id === target.id)?.authVersion).toBe(2);

    const oldSession = await app.request('/api/auth/session', { headers: { cookie: targetCookie } });
    expect(oldSession.status).toBe(401);
    close();
  });

  it('dua Bendahara yang saling menurunkan role tidak dapat sama-sama sukses', async () => {
    const { app, db, close } = makeApp();
    const firstCookie = await setup(app);
    insertUser(db, 'bendahara2', 'bendahara');
    const secondCookie = await loginInserted(app, 'bendahara2');
    const firstPatch = {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', cookie: firstCookie, ...userHeader },
      body: JSON.stringify({ role: 'viewer' })
    };
    const secondPatch = {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', cookie: secondCookie, ...userHeader },
      body: JSON.stringify({ role: 'viewer' })
    };

    const [firstResponse, secondResponse] = await Promise.all([
      app.request('/api/users/2', firstPatch),
      app.request('/api/users/1', secondPatch)
    ]);
    const statuses = [firstResponse.status, secondResponse.status].sort((left, right) => left - right);
    expect(statuses[0]).toBe(200);
    expect([401, 403, 409]).toContain(statuses[1]);

    const remaining = db.select().from(users).all()
      .filter((row) => row.role === 'bendahara' && row.isActive);
    expect(remaining).toHaveLength(1);
    close();
  });

  it('reset passphrase Bendahara mencabut sesi target tanpa membuat sesi target baru', async () => {
    const { app, db, close } = makeApp();
    const bendaharaCookie = await setup(app);
    const target = insertUser(db, 'viewer1', 'viewer');
    const targetCookie = await loginInserted(app, 'viewer1');

    const reset = await app.request(`/api/users/${target.id}/reset-passphrase`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: bendaharaCookie, ...userHeader },
      body: JSON.stringify({ newPassphrase: 'passphrase-reset-1' })
    });
    expect(reset.status).toBe(200);
    expect(reset.headers.get('set-cookie')).toBeNull();
    expect((await app.request('/api/auth/session', { headers: { cookie: targetCookie } })).status).toBe(401);

    const oldLogin = await login(app, 'viewer1');
    expect(oldLogin.status).toBe(401);
    const newLogin = await login(app, 'viewer1', 'passphrase-reset-1');
    expect(newLogin.status).toBe(200);
    close();
  }, 20000);
});

describe('matrix otorisasi route aktual', () => {
  it('RT read-only, Viewer hanya ringkasan/laporan/auth, dan Bendahara tidak pernah 403 karena role', async () => {
    const { app, db, close } = makeApp();
    const bendaharaCookie = await setup(app);
    insertUser(db, 'rt1', 'rt');
    insertUser(db, 'viewer1', 'viewer');
    const rtCookie = await loginInserted(app, 'rt1');
    const viewerCookie = await loginInserted(app, 'viewer1');

    const cookies = { bendahara: bendaharaCookie, rt: rtCookie, viewer: viewerCookie } as const;
    for (const policy of routePolicies.filter((row) => row.access !== 'public' && row.path !== '/auth/logout' && row.path !== '/auth/change-passphrase')) {
      const path = `/api${policy.path.replace(/:id/g, '1')}`;
      for (const [role, cookie] of Object.entries(cookies) as Array<['bendahara' | 'rt' | 'viewer', string]>) {
        const response = await app.request(path, {
          method: policy.method,
          headers: { cookie, 'content-type': 'application/json', ...userHeader },
          body: policy.method === 'GET' ? undefined : '{}'
        });
        const allowed = policy.access === 'all-authenticated'
          || role === 'bendahara'
          || (policy.access === 'bendahara-rt' && role === 'rt');
        if (!allowed) {
          expect(response.status, `${role} ${policy.method} ${policy.path}`).toBe(403);
        } else {
          expect(response.status, `${role} ${policy.method} ${policy.path}`).not.toBe(403);
        }
      }
    }
    close();
  }, 30000);
});
