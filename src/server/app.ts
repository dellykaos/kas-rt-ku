import { randomBytes, createHash } from 'node:crypto';
import argon2 from 'argon2';
import { asc, eq, lt } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { getConnInfo } from '@hono/node-server/conninfo';
import { serveStatic } from '@hono/node-server/serve-static';
import { join } from 'node:path';
import type { AppDatabase } from './db/index.js';
import { households, householdStatusChanges, sessions, settings, users } from './db/schema.js';
import { isValidMonth, parseHouseholdCsv, statusAt, validateHouseholdInput, type HouseStatus } from '../shared/domain.js';

const sessionCookieName = 'kasrt_session';
const sessionMaxAgeSeconds = 30 * 24 * 60 * 60;
const loginWindowMs = 60_000;
const loginMaxAttempts = 5;

type UserRow = typeof users.$inferSelect;

type Variables = {
  user: UserRow;
};

export function createApp({ db, clientRoot }: { db: AppDatabase; clientRoot?: string }) {
  const app = new Hono();
  app.route('/api', createApi(db));
  if (clientRoot) {
    app.use('*', serveStatic({ root: clientRoot }));
    app.get('*', serveStatic({ path: join(clientRoot, 'index.html') }));
  }
  return app;
}

export function createApi(db: AppDatabase) {
  const api = new Hono<{ Variables: Variables }>();
  const loginAttemptsByIp = new Map<string, number[]>();
  let loginAttemptsForAccount: number[] = [];

  api.use('*', async (c, next) => {
    if (isPublicAuthPath(c.req.path)) {
      await next();
      return;
    }

    const token = getCookie(c)[sessionCookieName];
    const user = token ? userForSession(db, token) : null;
    if (!user) {
      return c.json({ error: 'Sesi tidak valid. Silakan masuk kembali.' }, 401);
    }
    c.set('user', user);
    await next();
  });

  api.get('/auth/setup', (c) => {
    return c.json({ needsSetup: countUsers(db) === 0 });
  });

  api.post('/auth/setup', async (c) => {
    if (countUsers(db) > 0) {
      return c.json({ error: 'Passphrase sudah pernah dibuat.' }, 409);
    }
    const body = await parseJson(c.req.raw);
    const passphrase = typeof body.passphrase === 'string' ? body.passphrase : '';
    const passphraseError = validatePassphrase(passphrase);
    if (passphraseError) {
      return c.json({ error: passphraseError }, 400);
    }

    const passphraseHash = await argon2.hash(passphrase, { type: argon2.argon2id });
    const now = new Date().toISOString();
    const user = db.insert(users).values({
      username: 'bendahara',
      passphraseHash,
      createdAt: now
    }).returning().get();
    createSession(c, db, user.id);
    return c.json({ ok: true });
  });

  api.post('/auth/login', async (c) => {
    const key = clientKey(c);
    const now = Date.now();
    const attemptsForIp = (loginAttemptsByIp.get(key) ?? []).filter((time) => now - time < loginWindowMs);
    loginAttemptsForAccount = loginAttemptsForAccount.filter((time) => now - time < loginWindowMs);
    if (attemptsForIp.length >= loginMaxAttempts || loginAttemptsForAccount.length >= loginMaxAttempts) {
      loginAttemptsByIp.set(key, attemptsForIp);
      return c.json({ error: 'Terlalu banyak percobaan masuk. Coba lagi satu menit kemudian.' }, 429);
    }
    attemptsForIp.push(now);
    loginAttemptsForAccount.push(now);
    loginAttemptsByIp.set(key, attemptsForIp);

    const body = await parseJson(c.req.raw);
    const passphrase = typeof body.passphrase === 'string' ? body.passphrase : '';
    const user = db.select().from(users).where(eq(users.username, 'bendahara')).get();
    if (!user || !(await argon2.verify(user.passphraseHash, passphrase))) {
      return c.json({ error: 'Passphrase salah.' }, 401);
    }

    createSession(c, db, user.id);
    return c.json({ ok: true });
  });

  api.post('/auth/logout', (c) => {
    const token = getCookie(c)[sessionCookieName];
    if (token) {
      db.delete(sessions).where(eq(sessions.tokenHash, hashToken(token))).run();
    }
    deleteCookie(c, sessionCookieName, { path: '/' });
    return c.json({ ok: true });
  });

  api.get('/auth/session', (c) => {
    const user = c.get('user');
    return c.json({ username: user.username });
  });

  api.get('/settings', (c) => {
    return c.json(readSettings(db));
  });

  api.put('/settings', async (c) => {
    const body = await parseJson(c.req.raw);
    const validation = validateSettingsPatch(body);
    if (!validation.ok) {
      return c.json({ error: validation.error }, 400);
    }

    for (const [key, value] of Object.entries(validation.values)) {
      db.update(settings).set({ value: String(value) }).where(eq(settings.key, key)).run();
    }
    return c.json(readSettings(db));
  });


  api.get('/households', (c) => {
    return c.json(listHouseholds(db));
  });

  api.post('/households', async (c) => {
    const body = await parseJson(c.req.raw);
    const input = householdInputFromBody(body);
    if (!input.ok) {
      return c.json({ error: input.error }, 400);
    }
    const validation = validateHouseholdInput(input.value, existingHouseholdLabels(db));
    if (!validation.ok) {
      return c.json({ error: validation.error }, 400);
    }

    const row = db.insert(households).values({
      ...validation.value,
      createdAt: new Date().toISOString()
    }).returning().get();
    return c.json(serializeHousehold(row, []), 201);
  });

  api.put('/households/:id', async (c) => {
    const household = findHousehold(db, c.req.param('id'));
    if (!household) {
      return c.json({ error: 'Kavling tidak ditemukan.' }, 404);
    }
    const body = await parseJson(c.req.raw);
    const input = householdInputFromBody(body);
    if (!input.ok) {
      return c.json({ error: input.error }, 400);
    }
    const validation = validateHouseholdInput(input.value, existingHouseholdLabels(db), household.label);
    if (!validation.ok) {
      return c.json({ error: validation.error }, 400);
    }

    db.update(households).set(validation.value).where(eq(households.id, household.id)).run();
    const updated = findHousehold(db, String(household.id));
    if (!updated) {
      return c.json({ error: 'Kavling tidak ditemukan.' }, 404);
    }
    return c.json(serializeHousehold(updated, statusChangesFor(db, household.id)));
  });

  api.delete('/households/:id', (c) => {
    const household = findHousehold(db, c.req.param('id'));
    if (!household) {
      return c.json({ error: 'Kavling tidak ditemukan.' }, 404);
    }
    db.delete(households).where(eq(households.id, household.id)).run();
    return c.json({ ok: true });
  });

  api.post('/households/:id/status-changes', async (c) => {
    const household = findHousehold(db, c.req.param('id'));
    if (!household) {
      return c.json({ error: 'Kavling tidak ditemukan.' }, 404);
    }
    const body = await parseJson(c.req.raw);
    const status = body.status;
    const effectiveMonth = body.effective_month;
    if (status !== 'dihuni' && status !== 'kosong' && status !== 'disita') {
      return c.json({ error: 'Status harus dihuni, kosong, atau disita.' }, 400);
    }
    if (typeof effectiveMonth !== 'string' || !isValidMonth(effectiveMonth)) {
      return c.json({ error: 'Bulan berlaku harus memakai format YYYY-MM.' }, 400);
    }
    const duplicate = db.select().from(householdStatusChanges)
      .where(eq(householdStatusChanges.householdId, household.id))
      .all()
      .some((row) => row.effectiveMonth === effectiveMonth);
    if (duplicate) {
      return c.json({ error: 'Sudah ada perubahan status pada bulan yang sama.' }, 400);
    }

    db.insert(householdStatusChanges).values({
      householdId: household.id,
      status,
      effectiveMonth
    }).run();
    return c.json(serializeHousehold(household, statusChangesFor(db, household.id)), 201);
  });

  api.get('/households/:id/status-at', (c) => {
    const household = findHousehold(db, c.req.param('id'));
    if (!household) {
      return c.json({ error: 'Kavling tidak ditemukan.' }, 404);
    }
    const month = c.req.query('month') ?? '';
    if (!isValidMonth(month)) {
      return c.json({ error: 'Bulan harus memakai format YYYY-MM.' }, 400);
    }
    const changes = statusChangesFor(db, household.id).map((row) => ({
      status: row.status,
      effectiveMonth: row.effective_month
    }));
    return c.json({ month, status: statusAt(changes, month) });
  });

  api.post('/households/import', async (c) => {
    const body = await parseJson(c.req.raw);
    if (typeof body.csv !== 'string' || body.csv.trim() === '') {
      return c.json({ error: 'CSV impor wajib diisi.' }, 400);
    }
    const result = parseHouseholdCsv(body.csv, existingHouseholdLabels(db));
    const now = new Date().toISOString();
    db.transaction((tx) => {
      for (const row of result.accepted) {
        tx.insert(households).values({ ...row, createdAt: now }).run();
      }
    });
    return c.json({
      accepted_count: result.accepted.length,
      rejected_count: result.rejected.length,
      rejected: result.rejected.map((row) => ({ row_number: row.rowNumber, reason: row.reason }))
    });
  });

  return api;
}


type HouseholdRow = typeof households.$inferSelect;

function listHouseholds(db: AppDatabase) {
  const rows = db.select().from(households)
    .orderBy(asc(households.houseNumber), asc(households.houseLetter))
    .all();
  return rows.map((row) => serializeHousehold(row, statusChangesFor(db, row.id)));
}

function findHousehold(db: AppDatabase, idValue: string): HouseholdRow | null {
  if (!/^\d+$/.test(idValue)) {
    return null;
  }
  return db.select().from(households).where(eq(households.id, Number(idValue))).get() ?? null;
}

function existingHouseholdLabels(db: AppDatabase): string[] {
  return db.select({ label: households.label }).from(households).all().map((row) => row.label);
}

function statusChangesFor(db: AppDatabase, householdId: number) {
  return db.select().from(householdStatusChanges)
    .where(eq(householdStatusChanges.householdId, householdId))
    .orderBy(asc(householdStatusChanges.effectiveMonth))
    .all()
    .map((row) => ({
      id: row.id,
      status: row.status,
      effective_month: row.effectiveMonth
    }));
}

function serializeHousehold(
  row: HouseholdRow,
  changes: Array<{ id: number; status: HouseStatus; effective_month: string }>
) {
  return {
    id: row.id,
    house_number: row.houseNumber,
    house_letter: row.houseLetter,
    label: row.label,
    unique_code: row.uniqueCode,
    head_name: row.headName,
    wa_phone: row.waPhone,
    billing_start_month: row.billingStartMonth,
    opening_arrears_months: row.openingArrearsMonths,
    created_at: row.createdAt,
    status_changes: changes
  };
}

function householdInputFromBody(body: Record<string, unknown>):
  { ok: true; value: Parameters<typeof validateHouseholdInput>[0] } | { ok: false; error: string } {
  const houseNumber = body.house_number;
  const houseLetter = body.house_letter;
  const headName = body.head_name;
  const waPhone = body.wa_phone;
  const billingStartMonth = body.billing_start_month;
  const openingArrearsMonths = body.opening_arrears_months;

  if (typeof houseNumber !== 'number') {
    return { ok: false, error: 'Nomor rumah harus berupa angka.' };
  }
  if (typeof houseLetter !== 'string') {
    return { ok: false, error: 'Huruf rumah harus berupa teks.' };
  }
  if (typeof headName !== 'string') {
    return { ok: false, error: 'Nama kepala keluarga harus berupa teks.' };
  }
  if (waPhone !== null && typeof waPhone !== 'string') {
    return { ok: false, error: 'Nomor WA harus berupa teks atau null.' };
  }
  if (typeof billingStartMonth !== 'string') {
    return { ok: false, error: 'Bulan mulai iuran harus berupa teks.' };
  }
  if (typeof openingArrearsMonths !== 'number') {
    return { ok: false, error: 'Saldo awal tunggakan harus berupa angka.' };
  }

  return {
    ok: true,
    value: {
      houseNumber,
      houseLetter,
      headName,
      waPhone,
      billingStartMonth,
      openingArrearsMonths
    }
  };
}

function isPublicAuthPath(path: string): boolean {
  return path === '/auth/setup' || path === '/auth/login' || path === '/api/auth/setup' || path === '/api/auth/login';
}

function countUsers(db: AppDatabase): number {
  return db.select().from(users).all().length;
}

function userForSession(db: AppDatabase, token: string): UserRow | null {
  const tokenHash = hashToken(token);
  const session = db.select().from(sessions).where(eq(sessions.tokenHash, tokenHash)).get();
  if (!session) {
    return null;
  }
  if (new Date(session.expiresAt).getTime() <= Date.now()) {
    db.delete(sessions).where(eq(sessions.tokenHash, tokenHash)).run();
    return null;
  }
  db.delete(sessions).where(lt(sessions.expiresAt, new Date().toISOString())).run();
  return db.select().from(users).where(eq(users.id, session.userId)).get() ?? null;
}

function createSession(
  c: Context,
  db: AppDatabase,
  userId: number
) {
  const token = randomBytes(32).toString('base64url');
  const now = new Date();
  const expiresAt = new Date(now.getTime() + sessionMaxAgeSeconds * 1000);
  db.insert(sessions).values({
    tokenHash: hashToken(token),
    userId,
    expiresAt: expiresAt.toISOString(),
    createdAt: now.toISOString()
  }).run();
  setCookie(c, sessionCookieName, token, {
    path: '/',
    httpOnly: true,
    secure: true,
    sameSite: 'Lax',
    maxAge: sessionMaxAgeSeconds
  });
}

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function clientKey(c: Context): string {
  const remoteAddress = connectionAddress(c);
  if (isTrustedProxy(remoteAddress)) {
    return c.req.header('x-forwarded-for')?.split(',')[0]?.trim() || remoteAddress;
  }
  return remoteAddress;
}

function connectionAddress(c: Context): string {
  try {
    return getConnInfo(c).remote.address ?? 'unknown';
  } catch {
    return 'unknown';
  }
}

function isTrustedProxy(remoteAddress: string): boolean {
  return (process.env.TRUST_PROXY_IPS ?? '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean)
    .includes(remoteAddress);
}

function validatePassphrase(passphrase: string): string | null {
  if (passphrase.length < 8) {
    return 'Passphrase minimal 8 karakter.';
  }
  return null;
}

async function parseJson(request: Request): Promise<Record<string, unknown>> {
  try {
    const body: unknown = await request.json();
    return body && typeof body === 'object' && !Array.isArray(body) ? body as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

const numericSettingKeys = ['billing_open_day', 'due_day', 'book_cutoff_day', 'monthly_fee_sen'] as const;
const stringSettingKeys = [
  'bca_account_no',
  'bca_account_name',
  'treasurer_name',
  'deputy_name',
  'wa_reminder_template'
] as const;

type NumericSettingKey = typeof numericSettingKeys[number];
type StringSettingKey = typeof stringSettingKeys[number];
type SettingsValues = Partial<Record<NumericSettingKey, number> & Record<StringSettingKey, string>>;

function readSettings(db: AppDatabase): Record<NumericSettingKey, number> & Record<StringSettingKey, string> {
  const rows = db.select().from(settings).all();
  const values = Object.fromEntries(rows.map((row) => [row.key, row.value]));
  return {
    billing_open_day: Number(values.billing_open_day),
    due_day: Number(values.due_day),
    book_cutoff_day: Number(values.book_cutoff_day),
    monthly_fee_sen: Number(values.monthly_fee_sen),
    bca_account_no: values.bca_account_no ?? '',
    bca_account_name: values.bca_account_name ?? '',
    treasurer_name: values.treasurer_name ?? '',
    deputy_name: values.deputy_name ?? '',
    wa_reminder_template: values.wa_reminder_template ?? ''
  };
}

function validateSettingsPatch(body: Record<string, unknown>):
  { ok: true; values: SettingsValues } | { ok: false; error: string } {
  const values: SettingsValues = {};
  for (const [key, value] of Object.entries(body)) {
    if ((numericSettingKeys as readonly string[]).includes(key)) {
      if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
        return { ok: false, error: numericSettingError(key as NumericSettingKey) };
      }
      if (key !== 'monthly_fee_sen' && (value < 1 || value > 28)) {
        return { ok: false, error: numericSettingError(key as NumericSettingKey) };
      }
      values[key as NumericSettingKey] = value;
      continue;
    }
    if ((stringSettingKeys as readonly string[]).includes(key)) {
      if (typeof value !== 'string') {
        return { ok: false, error: 'Pengaturan teks harus berupa string.' };
      }
      values[key as StringSettingKey] = value;
      continue;
    }
    return { ok: false, error: `Pengaturan tidak dikenal: ${key}.` };
  }
  return { ok: true, values };
}

function numericSettingError(key: NumericSettingKey): string {
  if (key === 'monthly_fee_sen') {
    return 'Iuran bulanan harus berupa integer sen.';
  }
  return 'Tanggal pengaturan harus berupa integer 1 sampai 28.';
}
