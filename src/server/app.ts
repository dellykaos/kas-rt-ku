import { randomBytes, createHash } from 'node:crypto';
import argon2 from 'argon2';
import { and, asc, desc, eq, inArray, lt } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { getConnInfo } from '@hono/node-server/conninfo';
import { serveStatic } from '@hono/node-server/serve-static';
import { join } from 'node:path';
import type { AppDatabase } from './db/index.js';
import { accounts, bankImports, bankTxMatches, households, householdMonthlyHistory, householdStatusChanges, paymentAllocations, payments, reportAssets, senderAliases, sessions, settings, users, waReminders } from './db/schema.js';
import { allocatePayment, arrearsFor, billingCycleForDate, bookMonth, compareHouseholdLabels, isValidDate, isValidMonth, parseHouseholdCsv, statusAt, validateHouseholdInput, type HouseStatus } from '../shared/domain.js';
import { normalizeSenderName } from '../shared/bca.js';
import { reminderMessage, waUrl } from '../shared/wa-reminder.js';
import { validateCashTransactionInput } from '../shared/cash-transaction.js';
import { monthlyReportToCsv } from '../shared/monthly-report-view.js';
import { projectMonthlyReportForViewer } from '../shared/monthly-report-projection.js';
import { getCashSummary } from './cash-summary.js';
import {
  CashServiceError,
  confirmCashOpening,
  createCashTransaction,
  createExpenseCategory,
  findCashTransaction,
  getCashBook,
  listCashTransactions,
  listExpenseCategories,
  jakartaDateString,
  readCashOpening,
  readReceiptImage,
  reverseCashTransaction,
  reversedTransactionId,
  reversedTransactionIds,
  serializeCashTransaction,
  updateReceipt
} from './cash-book.js';
import { buildMonthlyReportFromDb } from './monthly-report-service.js';
import { getHistoricalCashReport, projectHistoricalCashReportForViewer } from './cash-report-history-service.js';
import { validatePassphrase } from './auth/passphrase-policy.js';
import { accessAllowsRole, policyFor } from './auth/access-policy.js';
import { createAttemptLimiter } from './auth/attempt-limiter.js';
import { canonicalUsername, createUserAccount, findUserByUsername, patchUserAccount, resetUserPassphrase, serializeUser, validateUsername } from './auth/users.js';

const sessionCookieName = 'kasrt_session';
const sessionMaxAgeSeconds = 30 * 24 * 60 * 60;
const loginWindowMs = 60_000;
const loginUsernameMaxAttempts = 5;
const loginIpMaxAttempts = 30;
const defaultThrottleMaxKeys = 10_000;
const maxLoginRequestBytes = 16 * 1024;
const dummyPassphraseHash = '$argon2id$v=19$m=65536,t=3,p=4$3Xsx/7PnZjcERr14bWTGSQ$FAIm9u2RB/mambseg6UnXrH66QzDXHaYVU9s3/wurYA';

type UserRow = typeof users.$inferSelect;

type Variables = {
  user: UserRow;
};

export function createApp({
  db,
  clientRoot,
  now,
  throttleMaxKeys
}: {
  db: AppDatabase;
  clientRoot?: string;
  now?: () => Date;
  throttleMaxKeys?: number;
}) {
  const app = new Hono();
  app.use('*', async (c, next) => {
    await next();
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('X-Frame-Options', 'DENY');
    c.header('Content-Security-Policy', "frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'self'");
    c.header('Referrer-Policy', 'no-referrer');
  });
  app.route('/api', createApi(db, { now, throttleMaxKeys }));
  if (clientRoot) {
    app.use('*', serveStatic({ root: clientRoot }));
    app.get('*', serveStatic({ path: join(clientRoot, 'index.html') }));
  }
  return app;
}

export function createApi(db: AppDatabase, options: { now?: () => Date; throttleMaxKeys?: number } = {}) {
  const now = options.now ?? (() => new Date());
  const throttleMaxKeys = options.throttleMaxKeys ?? defaultThrottleMaxKeys;
  const api = new Hono<{ Variables: Variables }>();
  const loginAttemptsByIp = createAttemptLimiter({
    windowMs: loginWindowMs,
    maxAttempts: loginIpMaxAttempts,
    maxKeys: throttleMaxKeys
  });
  const loginAttemptsByUsername = createAttemptLimiter({
    windowMs: loginWindowMs,
    maxAttempts: loginUsernameMaxAttempts,
    maxKeys: throttleMaxKeys
  });
  const passphraseAttempts = createAttemptLimiter({
    windowMs: loginWindowMs,
    maxAttempts: loginUsernameMaxAttempts,
    maxKeys: throttleMaxKeys
  });

  api.use('*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    await next();
  });

  api.use('*', async (c, next) => {
    const policy = policyFor(c.req.method, c.req.path);
    if (policy?.access === 'public') {
      await next();
      return;
    }

    const token = getCookie(c)[sessionCookieName];
    const user = token ? userForSession(db, token) : null;
    if (!user) {
      return c.json({ error: 'Sesi tidak valid. Silakan masuk kembali.' }, 401);
    }
    const access = policy?.access ?? 'bendahara';
    if (!accessAllowsRole(access, user.role)) {
      return c.json({ error: 'Akses tidak diizinkan untuk role ini.' }, 403);
    }
    c.set('user', user);
    await next();
  });

  api.get('/auth/setup', (c) => {
    return c.json({ needsSetup: countUsers(db) === 0, demoMode: isDemoMode(db) });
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
    let userId: number | null = null;
    const created = db.transaction((tx) => {
      if (countUsers(tx) > 0) {
        return false;
      }
      const user = tx.insert(users).values({
        username: 'bendahara',
        displayName: 'Bendahara',
        role: 'bendahara',
        isActive: true,
        authVersion: 1,
        passphraseHash,
        createdAt: now
      }).returning().get();
      userId = user.id;
      return true;
    }, { behavior: 'immediate' });
    if (!created || userId === null) {
      return c.json({ error: 'Passphrase sudah pernah dibuat.' }, 409);
    }
    createSession(c, db, userId);
    return c.json({ ok: true });
  });

  api.post('/auth/login', async (c) => {
    let body: Record<string, unknown>;
    try {
      body = parseJsonBuffer(await readLimitedRequestBody(c.req.raw, maxLoginRequestBytes));
    } catch (error) {
      if (error instanceof RequestTooLargeError) {
        return c.json({ error: 'Permintaan terlalu besar.' }, 413);
      }
      throw error;
    }
    const username = canonicalUsername(typeof body.username === 'string' ? body.username : 'bendahara');
    const passphrase = typeof body.passphrase === 'string' ? body.passphrase : '';
    const usernameKey = `u:${username}`;
    const ipKey = clientKey(c);
    const usernameFormatInvalid = validateUsername(username) !== null;
    if (loginAttemptsByIp.isLimited(ipKey)
      || (!usernameFormatInvalid && loginAttemptsByUsername.isLimited(usernameKey))) {
      return c.json({ error: 'Terlalu banyak percobaan masuk. Coba lagi satu menit kemudian.' }, 429);
    }
    if (usernameFormatInvalid) {
      loginAttemptsByIp.record(ipKey);
      return c.json({ error: 'Username atau passphrase salah.' }, 401);
    }

    const user = username ? findUserByUsername(db, username) : null;
    const hashToVerify = user?.passphraseHash ?? dummyPassphraseHash;
    let passphraseMatches = false;
    try {
      passphraseMatches = await argon2.verify(hashToVerify, passphrase);
    } catch {
      passphraseMatches = false;
    }
    if (!user || !user.isActive || !passphraseMatches) {
      loginAttemptsByUsername.record(usernameKey);
      loginAttemptsByIp.record(ipKey);
      return c.json({ error: 'Username atau passphrase salah.' }, 401);
    }

    const session = createSessionMaterial(user.id);
    const sessionAccepted = db.transaction((tx) => {
      const currentUser = tx.select().from(users).where(eq(users.id, user.id)).get();
      if (!currentUser
        || !currentUser.isActive
        || currentUser.passphraseHash !== user.passphraseHash
        || currentUser.authVersion !== user.authVersion) {
        return false;
      }
      tx.insert(sessions).values(session).run();
      return true;
    }, { behavior: 'immediate' });
    if (!sessionAccepted) {
      loginAttemptsByUsername.record(usernameKey);
      loginAttemptsByIp.record(ipKey);
      return c.json({ error: 'Username atau passphrase salah.' }, 401);
    }
    loginAttemptsByUsername.clear(usernameKey);
    setSessionCookie(c, session.token);
    return c.json({ ok: true });
  });

  api.post('/auth/change-passphrase', async (c) => {
    if (c.req.header('sec-fetch-site')?.toLowerCase() === 'cross-site'
      || c.req.header('x-kasrt-request') !== 'change-passphrase') {
      return c.json({ error: 'Permintaan tidak diizinkan.' }, 403);
    }
    if (!isJsonContentType(c.req.header('content-type'))) {
      return c.json({ error: 'Format permintaan tidak didukung.' }, 415);
    }
    if (isDemoMode(db)) {
      return c.json({ error: 'Ganti passphrase tidak tersedia di mode demo.' }, 403);
    }
    const user = c.get('user');
    const passphraseThrottleKey = `${user.id}|${clientKey(c)}`;
    if (passphraseAttempts.isLimited(passphraseThrottleKey)) {
      return c.json({ error: 'Terlalu banyak percobaan ganti passphrase. Coba lagi satu menit kemudian.' }, 429);
    }

    const body = await parseJson(c.req.raw);
    if (typeof body.currentPassphrase !== 'string' || typeof body.newPassphrase !== 'string') {
      return c.json({ error: 'Body harus berisi currentPassphrase dan newPassphrase sebagai string.' }, 400);
    }
    const { currentPassphrase, newPassphrase } = body;
    const newPassphraseError = validatePassphrase(newPassphrase);
    if (newPassphraseError) {
      return c.json({ error: newPassphraseError, field: 'new' }, 400);
    }

    let currentMatches = false;
    try {
      currentMatches = await argon2.verify(user.passphraseHash, currentPassphrase);
    } catch {
      return c.json({ error: 'Passphrase tidak dapat diganti. Coba lagi.' }, 500);
    }
    if (!currentMatches) {
      passphraseAttempts.record(passphraseThrottleKey);
      return c.json({ error: 'Passphrase saat ini salah.', field: 'current' }, 400);
    }
    if (newPassphrase === currentPassphrase) {
      return c.json({ error: 'Passphrase baru harus berbeda dari yang sekarang.', field: 'new' }, 400);
    }

    let newPassphraseHash: string;
    try {
      newPassphraseHash = await argon2.hash(newPassphrase, { type: argon2.argon2id });
    } catch {
      return c.json({ error: 'Passphrase tidak dapat diganti. Coba lagi.' }, 500);
    }

    const token = getCookie(c)[sessionCookieName];
    if (!token) {
      return c.json({ error: 'Sesi tidak valid. Silakan masuk kembali.' }, 401);
    }
    const session = createSessionMaterial(user.id);
    let rotation: 'ok' | 'session' | 'conflict';
    try {
      rotation = db.transaction((tx) => {
        const currentSession = tx.select().from(sessions).where(eq(sessions.tokenHash, hashToken(token))).get();
        if (!currentSession || new Date(currentSession.expiresAt).getTime() <= Date.now()) {
          return 'session' as const;
        }
        const currentUser = tx.select().from(users).where(eq(users.id, user.id)).get();
        if (!currentUser
          || !currentUser.isActive
          || currentUser.passphraseHash !== user.passphraseHash
          || currentUser.authVersion !== user.authVersion) {
          return 'conflict' as const;
        }
        const updated = tx.update(users)
          .set({ passphraseHash: newPassphraseHash, authVersion: user.authVersion + 1 })
          .where(and(eq(users.id, user.id), eq(users.passphraseHash, user.passphraseHash), eq(users.authVersion, user.authVersion)))
          .run();
        if (updated.changes !== 1) {
          return 'conflict' as const;
        }
        tx.delete(sessions).where(eq(sessions.userId, user.id)).run();
        tx.insert(sessions).values(session).run();
        return 'ok' as const;
      }, { behavior: 'immediate' });
    } catch {
      return c.json({ error: 'Passphrase tidak dapat diganti. Coba lagi.' }, 500);
    }

    if (rotation === 'session') {
      return c.json({ error: 'Sesi tidak valid. Silakan masuk kembali.' }, 401);
    }
    if (rotation === 'conflict') {
      return c.json({ error: 'Passphrase sedang diubah di perangkat lain. Muat ulang lalu coba lagi.' }, 409);
    }
    passphraseAttempts.clear(passphraseThrottleKey);
    setSessionCookie(c, session.token);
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
    return c.json({ user: serializeUser(c.get('user')) });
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

    if (validation.values.book_cutoff_day !== undefined
      && validation.values.book_cutoff_day !== readSettings(db).book_cutoff_day
      && readCashOpening(db).status === 'confirmed') {
      return c.json({ error: 'BOOK_CUTOFF_LOCKED' }, 409);
    }

    for (const [key, value] of Object.entries(validation.values)) {
      db.update(settings).set({ value: String(value) }).where(eq(settings.key, key)).run();
    }
    return c.json(readSettings(db));
  });

  api.put('/settings/report-logo/:side', async (c) => {
    const slot = reportLogoSlot(c.req.param('side'));
    if (!slot) {
      return c.json({ error: 'Slot logo tidak dikenal.' }, 404);
    }
    let multipartBody: Buffer;
    try {
      multipartBody = await readLimitedRequestBody(c.req.raw, maxReportLogoRequestBytes);
    } catch {
      return c.json({ error: reportLogoSizeError(maxReportLogoBytes + 1) }, 413);
    }

    try {
      const contentType = c.req.header('content-type') ?? '';
      if (!contentType.toLowerCase().startsWith('multipart/form-data;')) {
        return c.json({ error: 'Logo harus dikirim sebagai multipart/form-data.' }, 400);
      }
      const boundedRequest = new Request('https://report-logo.local/upload', {
        method: 'POST',
        headers: { 'content-type': contentType },
        body: new Uint8Array(multipartBody)
      });
      const form = await boundedRequest.formData();
      const entries = [...form.entries()];
      const file = entries.length === 1 && entries[0][0] === 'logo' ? entries[0][1] : null;
      if (!isUploadedFile(file)) {
        return c.json({ error: 'Satu file logo wajib dilampirkan.' }, 400);
      }
      if (file.size > maxReportLogoBytes) {
        return c.json({ error: reportLogoSizeError(file.size) }, 413);
      }
      const image = Buffer.from(await file.arrayBuffer());
      if (image.length > maxReportLogoBytes) {
        return c.json({ error: reportLogoSizeError(image.length) }, 413);
      }
      const mime = validatedLogoMime(image, file.type);
      if (!mime) {
        return c.json({ error: 'Format file tidak didukung. Pakai PNG, JPG, atau WebP.' }, 400);
      }
      db.insert(reportAssets).values({ slot, image, mime })
        .onConflictDoUpdate({ target: reportAssets.slot, set: { image, mime } })
        .run();
      return c.json({ ok: true, side: c.req.param('side'), mime, bytes: image.length });
    } catch {
      return c.json({ error: 'Logo laporan tidak dapat disimpan.' }, 400);
    }
  });

  api.delete('/settings/report-logo/:side', (c) => {
    const slot = reportLogoSlot(c.req.param('side'));
    if (!slot) {
      return c.json({ error: 'Slot logo tidak dikenal.' }, 404);
    }
    db.delete(reportAssets).where(eq(reportAssets.slot, slot)).run();
    return c.json({ ok: true });
  });

  api.get('/settings/report-logo/:side', (c) => {
    const slot = reportLogoSlot(c.req.param('side'));
    if (!slot) {
      return c.json({ error: 'Slot logo tidak dikenal.' }, 404);
    }
    const row = db.select().from(reportAssets).where(eq(reportAssets.slot, slot)).get();
    if (!row) {
      return c.json({ error: 'Logo laporan tidak ditemukan.' }, 404);
    }
    c.header('Content-Type', row.mime);
    c.header('Cache-Control', 'private, no-store');
    c.header('X-Content-Type-Options', 'nosniff');
    return c.body(new Uint8Array(row.image));
  });

  api.get('/households', (c) => {
    return c.json(listHouseholds(db));
  });

  api.get('/households/:id/history', (c) => {
    const household = findHousehold(db, c.req.param('id'));
    if (!household) {
      return c.json({ error: 'Kavling tidak ditemukan.' }, 404);
    }
    const rows = db.select().from(householdMonthlyHistory)
      .where(eq(householdMonthlyHistory.householdId, household.id))
      .orderBy(asc(householdMonthlyHistory.billMonth))
      .all();
    c.header('Cache-Control', 'no-store');
    return c.json({
      household_id: household.id,
      label: 'riwayat dari rekap, bukan kas',
      history: rows.map((row) => ({
        bill_month: row.billMonth,
        semantic_status: row.semanticStatus
      }))
    });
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
    const hasPayments = db.select({ id: payments.id }).from(payments)
      .where(eq(payments.householdId, household.id))
      .get();
    if (hasPayments) {
      return c.json({ error: 'Kavling yang sudah memiliki pembayaran tidak dapat dihapus.' }, 400);
    }
    const hasBankTxMatch = db.select({ id: bankTxMatches.id }).from(bankTxMatches)
      .where(eq(bankTxMatches.householdId, household.id))
      .get();
    if (hasBankTxMatch) {
      return c.json({ error: 'Kavling ini masih menjadi kandidat di antrean manual mutasi bank. Proses dulu di sana, "Konfirmasi iuran" ke rumah yang benar atau tandai "Bukan iuran", lalu hapus kavling.' }, 400);
    }
    const hasWaReminder = db.select({ id: waReminders.id }).from(waReminders)
      .where(eq(waReminders.householdId, household.id))
      .get();
    if (hasWaReminder) {
      return c.json({ error: 'Kavling yang sudah memiliki catatan pengingat WA tidak dapat dihapus.' }, 400);
    }
    const hasMonthlyHistory = db.select({ id: householdMonthlyHistory.id }).from(householdMonthlyHistory)
      .where(eq(householdMonthlyHistory.householdId, household.id))
      .get();
    if (hasMonthlyHistory) {
      return c.json({ error: 'Kavling yang sudah memiliki riwayat rekap tidak dapat dihapus.' }, 400);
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

  api.get('/arrears', (c) => {
    const date = c.req.query('date') ?? localDateString(new Date());
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return c.json({ error: 'Tanggal harus memakai format YYYY-MM-DD.' }, 400);
    }

    const settingsValues = readSettings(db);
    const householdRows = db.select().from(households)
      .orderBy(asc(households.houseNumber), asc(households.houseLetter))
      .all();
    const rows = [];
    try {
      for (const household of householdRows) {
        const result = arrearsFor({
          household: {
            billingStartMonth: household.billingStartMonth,
            openingArrearsMonths: household.openingArrearsMonths
          },
          statusChanges: statusChangesFor(db, household.id).map((row) => ({
            status: row.status,
            effectiveMonth: row.effective_month
          })),
          asOfDate: date,
          existingAllocations: allocationsForHousehold(db, household.id, date).map((row) => ({
            billMonth: row.billMonth,
            amountSen: row.amountSen,
            isOpeningArrears: row.isOpeningArrears
          })),
          settings: {
            billingOpenDay: settingsValues.billing_open_day,
            dueDay: settingsValues.due_day,
            bookCutoffDay: settingsValues.book_cutoff_day,
            monthlyFeeSen: settingsValues.monthly_fee_sen
          }
        });
        if (result.arrears.length === 0) {
          continue;
        }
        rows.push({
          household_id: household.id,
          household_label: household.label,
          head_name: household.headName,
          arrears: result.arrears.map((entry) => ({
            month: entry.month,
            amount_sen: entry.amountSen,
            is_opening_arrears: entry.isOpeningArrears,
            frozen: entry.frozen
          })),
          arrears_months: result.activeArrearsMonths,
          total_amount_sen: result.totalActiveAmountSen,
          running: result.running
            ? { month: result.running.month, amount_sen: result.running.amountSen }
            : null
        });
      }
    } catch (error) {
      return c.json({ error: error instanceof Error ? error.message : 'Tunggakan tidak dapat dihitung.' }, 400);
    }

    rows.sort((left, right) => right.total_amount_sen - left.total_amount_sen);
    return c.json({ date, households: rows });
  });


  api.get('/reminders', (c) => {
    const date = c.req.query('date') ?? localDateString(now());
    if (!isValidDate(date)) {
      return c.json({ error: 'Tanggal harus memakai format YYYY-MM-DD.' }, 400);
    }

    const settingsValues = readSettings(db);
    const domainSettings = {
      billingOpenDay: settingsValues.billing_open_day,
      dueDay: settingsValues.due_day,
      bookCutoffDay: settingsValues.book_cutoff_day,
      monthlyFeeSen: settingsValues.monthly_fee_sen
    };
    const householdRows = db.select().from(households)
      .orderBy(asc(households.houseNumber), asc(households.houseLetter))
      .all();
    const rows = [];

    try {
      const cycle = billingCycleForDate(date, domainSettings);
      for (const household of householdRows) {
        const result = arrearsFor({
          household: {
            billingStartMonth: household.billingStartMonth,
            openingArrearsMonths: household.openingArrearsMonths
          },
          statusChanges: statusChangesFor(db, household.id).map((row) => ({
            status: row.status,
            effectiveMonth: row.effective_month
          })),
          asOfDate: date,
          existingAllocations: allocationsForHousehold(db, household.id).map((row) => ({
            billMonth: row.billMonth,
            amountSen: row.amountSen,
            isOpeningArrears: row.isOpeningArrears
          })),
          settings: domainSettings
        });
        const activeArrears = result.arrears.filter((entry) => !entry.frozen);
        if (activeArrears.length === 0 && !result.running) {
          continue;
        }

        const running = result.running
          ? { month: result.running.month, amount_sen: result.running.amountSen }
          : null;
        const totalAmountSen = activeArrears.reduce((total, entry) => total + entry.amountSen, 0)
          + (result.running?.amountSen ?? 0);
        const transferAmountSen = totalAmountSen + household.uniqueCode * 100;
        const message = reminderMessage({
          headName: household.headName,
          label: household.label,
          arrears: activeArrears.map((entry) => ({ month: entry.month, amountSen: entry.amountSen })),
          running: result.running ? { month: result.running.month, amountSen: result.running.amountSen } : null,
          dueDate: cycle.dueDate,
          bcaAccountNo: settingsValues.bca_account_no,
          bcaAccountName: settingsValues.bca_account_name,
          uniqueCode: household.uniqueCode,
          template: settingsValues.wa_reminder_template,
          cycleStatus: cycle.status
        });
        const lastRemindedAt = lastReminderAtFor(db, household.id);
        const warnedRecently = lastRemindedAt !== null
          && now().getTime() - new Date(lastRemindedAt).getTime() < 7 * 24 * 60 * 60 * 1000;

        rows.push({
          household_id: household.id,
          household_label: household.label,
          head_name: household.headName,
          wa_phone: household.waPhone,
          unique_code: household.uniqueCode,
          arrears: activeArrears.map((entry) => ({
            month: entry.month,
            amount_sen: entry.amountSen,
            is_opening_arrears: entry.isOpeningArrears
          })),
          running,
          total_amount_sen: totalAmountSen,
          transfer_amount_sen: transferAmountSen,
          message,
          wa_url: waUrl(household.waPhone, message),
          last_reminded_at: lastRemindedAt,
          warned_recently: warnedRecently
        });
      }
    } catch (error) {
      return c.json({ error: error instanceof Error ? error.message : 'Pengingat tidak dapat dihitung.' }, 400);
    }

    rows.sort((left, right) => {
      const leftArrearsSen = left.arrears.reduce((total, entry) => total + entry.amount_sen, 0);
      const rightArrearsSen = right.arrears.reduce((total, entry) => total + entry.amount_sen, 0);
      return rightArrearsSen - leftArrearsSen
        || compareHouseholdLabels(left.household_label, right.household_label);
    });
    const latestImport = db.select({ createdAt: bankImports.createdAt }).from(bankImports)
      .orderBy(desc(bankImports.createdAt), desc(bankImports.id))
      .limit(1)
      .get();
    return c.json({
      date,
      due_day: settingsValues.due_day,
      billing_open_day: settingsValues.billing_open_day,
      book_cutoff_day: settingsValues.book_cutoff_day,
      bca_account_no: settingsValues.bca_account_no,
      bca_account_name: settingsValues.bca_account_name,
      last_bank_import_at: latestImport?.createdAt ?? null,
      households: rows
    });
  });

  api.post('/households/:id/reminders', async (c) => {
    const household = findHousehold(db, c.req.param('id'));
    if (!household) {
      return c.json({ error: 'Kavling tidak ditemukan.' }, 404);
    }
    const body = await parseJson(c.req.raw);
    const kind = body.kind;
    const message = body.message;
    if (kind !== 'reminder' && kind !== 'bukti') {
      return c.json({ error: 'Jenis catatan WA harus reminder atau bukti.' }, 400);
    }
    if (typeof message !== 'string' || message.trim() === '') {
      return c.json({ error: 'Pesan WA wajib diisi.' }, 400);
    }

    const createdAt = now().toISOString();
    db.insert(waReminders).values({
      householdId: household.id,
      kind,
      message,
      recordedBy: c.get('user').id,
      createdAt
    }).run();
    return c.json({ ok: true, created_at: createdAt }, 201);
  });

  api.get('/summary/dues', (c) => {
    const date = c.req.query('date') ?? localDateString(new Date());
    if (!isValidDate(date)) {
      return c.json({ error: 'Tanggal harus memakai format YYYY-MM-DD yang valid.' }, 400);
    }

    const settingsValues = readSettings(db);
    const householdRows = db.select().from(households)
      .orderBy(asc(households.houseNumber), asc(households.houseLetter))
      .all();
    const domainSettings = {
      billingOpenDay: settingsValues.billing_open_day,
      dueDay: settingsValues.due_day,
      bookCutoffDay: settingsValues.book_cutoff_day,
      monthlyFeeSen: settingsValues.monthly_fee_sen
    };

    let billedCount = 0;
    let paidCount = 0;
    let runningCount = 0;
    let runningAmountSen = 0;
    let arrearsHouseholds = 0;
    let arrearsAmountSen = 0;
    const topArrears: Array<{
      household_id: number;
      label: string;
      arrears_months: number;
      total_amount_sen: number;
    }> = [];

    try {
      const cycle = billingCycleForDate(date, domainSettings);
      for (const household of householdRows) {
        const changes = statusChangesFor(db, household.id).map((row) => ({
          status: row.status,
          effectiveMonth: row.effective_month
        }));
        const allocationRows = allocationsForHousehold(db, household.id, date).map((row) => ({
          billMonth: row.billMonth,
          amountSen: row.amountSen,
          isOpeningArrears: row.isOpeningArrears
        }));
        const result = arrearsFor({
          household: {
            billingStartMonth: household.billingStartMonth,
            openingArrearsMonths: household.openingArrearsMonths
          },
          statusChanges: changes,
          asOfDate: date,
          existingAllocations: allocationRows,
          settings: domainSettings
        });

        const billed = household.billingStartMonth <= cycle.billedMonth
          && statusAt(changes, cycle.billedMonth) !== 'disita';
        if (billed) {
          billedCount += 1;
          const activeAllocations = allocationRows
            .filter((allocation) => allocation.billMonth === cycle.billedMonth)
            .reduce((total, allocation) => total + (allocation.amountSen === 0 ? 0 : allocation.amountSen > 0 ? 1 : -1), 0);
          if (activeAllocations > 0) {
            paidCount += 1;
          } else if (cycle.status === 'open' && result.running?.month === cycle.billedMonth) {
            runningCount += 1;
            runningAmountSen += result.running.amountSen;
          }
        }

        if (result.activeArrearsMonths > 0) {
          arrearsHouseholds += 1;
          arrearsAmountSen += result.totalActiveAmountSen;
          topArrears.push({
            household_id: household.id,
            label: household.label,
            arrears_months: result.activeArrearsMonths,
            total_amount_sen: result.totalActiveAmountSen
          });
        }
      }

      topArrears.sort((left, right) =>
        right.total_amount_sen - left.total_amount_sen
        || right.arrears_months - left.arrears_months
        || (left.label < right.label ? -1 : left.label > right.label ? 1 : 0)
      );
      const hasCycle = householdRows.some((household) => household.billingStartMonth <= cycle.billedMonth);
      return c.json({
        date,
        book_month: bookMonth(date, domainSettings),
        household_count: householdRows.length,
        billed_month: hasCycle ? cycle.billedMonth : null,
        due_date: hasCycle ? cycle.dueDate : null,
        cycle_status: hasCycle ? cycle.status : 'no_cycle',
        billed_count: billedCount,
        paid_count: paidCount,
        running_count: runningCount,
        running_amount_sen: runningAmountSen,
        arrears_households: arrearsHouseholds,
        arrears_amount_sen: arrearsAmountSen,
        coverage_ratio: billedCount === 0 ? 0 : paidCount / billedCount,
        top_arrears: topArrears.slice(0, 3)
      });
    } catch (error) {
      return c.json({ error: error instanceof Error ? error.message : 'Ringkasan iuran tidak dapat dihitung.' }, 400);
    }
  });

  api.get('/summary/cash', (c) => {
    try {
      const result = getCashSummary(db, {
        month: c.req.query('month'),
        asOfDate: c.req.query('asOfDate'),
        now: now()
      });
      c.header('Cache-Control', 'no-store');
      return c.json(result);
    } catch (error) {
      return cashServiceResponse(c, error, 'Ringkasan kas tidak dapat dihitung.');
    }
  });

  api.get('/accounts', (c) => {
    const rows = db.select().from(accounts).orderBy(asc(accounts.id)).all();
    return c.json(rows.map((row) => ({ id: row.id, name: publicAccountName(row.id) })));
  });

  api.put('/accounts/:id', async (c) => {
    const account = db.select().from(accounts).where(eq(accounts.id, c.req.param('id'))).get();
    if (!account) {
      return c.json({ error: 'Akun tidak ditemukan.' }, 404);
    }
    const body = await parseJson(c.req.raw);
    if ('openingBalanceSen' in body || 'opening_balance_sen' in body) {
      return c.json({ error: 'CASH_OPENING_LOCKED' }, 409);
    }
    if (typeof body.name !== 'string' || body.name.trim() === '' || body.name.length > 80) {
      return c.json({ error: 'Nama akun wajib diisi maksimal 80 karakter.' }, 400);
    }
    db.update(accounts).set({ name: body.name.trim() }).where(eq(accounts.id, account.id)).run();
    return c.json({ id: account.id, name: publicAccountName(account.id) });
  });

  api.get('/cash-opening', (c) => {
    return c.json(readCashOpening(db));
  });

  api.post('/cash-opening/confirm', async (c) => {
    const body = await parseJson(c.req.raw);
    try {
      const result = confirmCashOpening(db, { month: body.month, balances: body.balances }, c.get('user').id);
      return c.json(result, 201);
    } catch (error) {
      return cashServiceResponse(c, error, 'Saldo awal kas tidak dapat ditetapkan.');
    }
  });

  api.get('/cash-book', (c) => {
    const month = c.req.query('month') ?? '';
    try {
      return c.json(getCashBook(db, month, c.req.query('asOfDate')));
    } catch (error) {
      return cashServiceResponse(c, error, 'Buku kas tidak dapat dihitung.');
    }
  });


  api.get('/reports/monthly', (c) => {
    c.header('Cache-Control', 'private, no-store');
    const month = c.req.query('month') ?? '';
    if (!isValidMonth(month)) {
      return c.json({ error: 'Bulan laporan harus memakai format YYYY-MM.' }, 400);
    }
    const place = reportPlaceFromQuery(c.req.query('place'));
    if (!place.ok) {
      return c.json({ error: place.error }, 400);
    }
    try {
      const report = buildMonthlyReportFromDb(db, {
        month,
        settings: monthlyReportSettings(db),
        signature: { place: place.value, date: jakartaDateString(now()) }
      });
      if (report.status === 'ready' && c.get('user').role === 'viewer') {
        return c.json(projectMonthlyReportForViewer(report));
      }
      return c.json(report);
    } catch (error) {
      return monthlyReportErrorResponse(c, error);
    }
  });

  api.get('/reports/monthly.csv', (c) => {
    c.header('Cache-Control', 'private, no-store');
    const month = c.req.query('month') ?? '';
    if (!isValidMonth(month)) {
      return c.json({ error: 'Bulan laporan harus memakai format YYYY-MM.' }, 400);
    }
    const place = reportPlaceFromQuery(c.req.query('place'));
    if (!place.ok) {
      return c.json({ error: place.error }, 400);
    }
    try {
      const report = buildMonthlyReportFromDb(db, {
        month,
        settings: monthlyReportSettings(db),
        signature: { place: place.value, date: jakartaDateString(now()) }
      });
      if (report.status !== 'ready') {
        return c.json({ error: 'MONTHLY_REPORT_NOT_READY' }, 409);
      }
      const responseReport = c.get('user').role === 'viewer' ? projectMonthlyReportForViewer(report) : report;
      c.header('Content-Type', 'text/csv; charset=utf-8');
      c.header('Content-Disposition', `attachment; filename="laporan-kas-${month}.csv"`);
      return c.body(monthlyReportToCsv(responseReport));
    } catch (error) {
      return monthlyReportErrorResponse(c, error);
    }
  });

  api.get('/reports/historical', (c) => {
    c.header('Cache-Control', 'private, no-store');
    const month = c.req.query('month') ?? '';
    if (!isValidMonth(month)) {
      return c.json({ error: 'Bulan laporan historis harus memakai format YYYY-MM.' }, 400);
    }
    const report = getHistoricalCashReport(db, month);
    if (report.status === 'ready' && c.get('user').role === 'viewer') {
      return c.json(projectHistoricalCashReportForViewer(report));
    }
    return c.json(report);
  });

  api.get('/expense-categories', (c) => {
    return c.json(listExpenseCategories(db));
  });

  api.post('/expense-categories', async (c) => {
    const body = await parseJson(c.req.raw);
    try {
      return c.json(createExpenseCategory(db, body.name), 201);
    } catch (error) {
      return cashServiceResponse(c, error, 'Kategori tidak dapat disimpan.');
    }
  });

  api.get('/cash-transactions', (c) => {
    const month = c.req.query('month') ?? '';
    if (!isValidMonth(month)) {
      return c.json({ error: 'Bulan buku harus memakai format YYYY-MM.' }, 400);
    }
    try {
      const rows = listCashTransactions(db, month);
      const reversalIds = reversedTransactionIds(db, rows.map((row) => row.id));
      return c.json(rows.map((row) => serializeCashTransaction(row, reversalIds.get(row.id) ?? null)));
    } catch (error) {
      return cashServiceResponse(c, error, 'Transaksi kas tidak dapat dibaca.');
    }
  });

  api.post('/cash-transactions', async (c) => {
    const body = await parseJson(c.req.raw);
    const input = validateCashTransactionInput(body);
    if (!input.ok) {
      return c.json({ error: input.error }, 400);
    }
    try {
      const result = createCashTransaction(db, input.value, c.get('user').id);
      return c.json(serializeCashTransaction(result.row, reversedTransactionId(db, result.row.id)), result.created ? 201 : 200);
    } catch (error) {
      return cashServiceResponse(c, error, 'Transaksi kas tidak dapat disimpan.');
    }
  });

  api.post('/cash-transactions/:id/reverse', (c) => {
    try {
      const result = reverseCashTransaction(db, c.req.param('id'), c.get('user').id);
      return c.json(serializeCashTransaction(result.row, reversedTransactionId(db, result.row.id)), result.created ? 201 : 200);
    } catch (error) {
      return cashServiceResponse(c, error, 'Koreksi transaksi tidak dapat disimpan.');
    }
  });

  api.post('/cash-transactions/:id/receipt', async (c) => {
    const row = findCashTransaction(db, c.req.param('id'));
    if (!row) {
      return c.json({ error: 'Transaksi kas tidak ditemukan.' }, 404);
    }
    let multipartBody: Buffer;
    try {
      multipartBody = await readLimitedRequestBody(c.req.raw, maxReceiptRequestBytes);
    } catch {
      return c.json({ error: 'Foto nota maksimum 2 MB.' }, 413);
    }

    try {
      const contentType = c.req.header('content-type') ?? '';
      if (!contentType.toLowerCase().startsWith('multipart/form-data;')) {
        return c.json({ error: 'Foto nota harus dikirim sebagai multipart/form-data.' }, 400);
      }
      const boundedRequest = new Request('https://receipt.local/upload', {
        method: 'POST',
        headers: { 'content-type': contentType },
        body: new Uint8Array(multipartBody)
      });
      const form = await boundedRequest.formData();
      const entries = [...form.entries()];
      const file = entries.length === 1 && entries[0][0] === 'receipt' ? entries[0][1] : null;
      if (!isUploadedFile(file)) {
        return c.json({ error: 'Satu file foto nota wajib dilampirkan.' }, 400);
      }
      if (file.size > maxReceiptBytes) {
        return c.json({ error: 'Foto nota maksimum 2 MB.' }, 413);
      }
      const image = Buffer.from(await file.arrayBuffer());
      if (image.length > maxReceiptBytes) {
        return c.json({ error: 'Foto nota maksimum 2 MB.' }, 413);
      }
      const mime = validatedReceiptMime(image, file.type);
      if (!mime) {
        return c.json({ error: 'Foto nota harus berupa JPEG atau PNG yang valid.' }, 400);
      }
      const updated = updateReceipt(db, row, image, mime);
      return c.json(serializeCashTransaction(updated ?? row, reversedTransactionId(db, row.id)));
    } catch (error) {
      return cashServiceResponse(c, error, 'Foto nota tidak dapat disimpan.');
    }
  });

  api.get('/cash-transactions/:id/receipt', (c) => {
    const row = readReceiptImage(db, c.req.param('id'));
    if (!row?.receiptImage || !row.receiptMime) {
      return c.json({ error: 'Foto nota tidak ditemukan.' }, 404);
    }
    c.header('Content-Type', row.receiptMime);
    c.header('Cache-Control', 'private, no-store');
    c.header('X-Content-Type-Options', 'nosniff');
    return c.body(new Uint8Array(row.receiptImage));
  });

  api.get('/payments', (c) => {
    return c.json(listPayments(db));
  });

  api.post('/payments/preview', async (c) => {
    const body = await parseJson(c.req.raw);
    const input = paymentInputFromBody(body, false);
    if (!input.ok) {
      return c.json({ error: input.error }, 400);
    }
    const household = findHousehold(db, String(input.value.householdId));
    if (!household) {
      return c.json({ error: 'Kavling tidak ditemukan.' }, 404);
    }

    try {
      const plan = allocationPlanFor(db, household, input.value);
      return c.json({
        household_id: household.id,
        amount_sen: input.value.monthsCount * readSettings(db).monthly_fee_sen,
        allocations: serializeAllocationPlan(plan)
      });
    } catch (error) {
      return c.json({ error: error instanceof Error ? error.message : 'Alokasi tidak dapat dihitung.' }, 400);
    }
  });

  api.post('/payments', async (c) => {
    const body = await parseJson(c.req.raw);
    const input = paymentInputFromBody(body, true);
    if (!input.ok) {
      return c.json({ error: input.error }, 400);
    }
    if (input.value.idempotencyKey) {
      const existing = db.select().from(payments).where(eq(payments.idempotencyKey, input.value.idempotencyKey)).get();
      if (existing) {
        return c.json(serializePayment(db, existing), 200);
      }
    }
    const household = findHousehold(db, String(input.value.householdId));
    if (!household) {
      return c.json({ error: 'Kavling tidak ditemukan.' }, 404);
    }
    const account = db.select().from(accounts).where(eq(accounts.id, input.value.accountId)).get();
    if (!account) {
      return c.json({ error: 'Akun pembayaran tidak ditemukan.' }, 400);
    }

    try {
      const created = db.transaction((tx) => {
        const plan = allocationPlanFor(tx, household, input.value);
        const settingsValues = readSettings(tx);
        const payment = tx.insert(payments).values({
          householdId: household.id,
          paidOn: input.value.paidOn,
          monthsCount: input.value.monthsCount,
          amountSen: input.value.monthsCount * settingsValues.monthly_fee_sen,
          method: input.value.method,
          accountId: input.value.accountId,
          entryKind: 'normal',
          reversesPaymentId: null,
          idempotencyKey: input.value.idempotencyKey,
          recordedBy: c.get('user').id,
          createdAt: new Date().toISOString()
        }).returning().get();
        for (const allocation of plan) {
          tx.insert(paymentAllocations).values({
            paymentId: payment.id,
            billMonth: allocation.billMonth,
            amountSen: allocation.amountSen,
            isOpeningArrears: allocation.isOpeningArrears
          }).run();
        }
        return payment;
      });
      return c.json(serializePayment(db, created), 201);
    } catch (error) {
      return c.json({ error: error instanceof Error ? error.message : 'Pembayaran tidak dapat disimpan.' }, 400);
    }
  });

  api.post('/payments/:id/reversal', (c) => {
    const original = findPayment(db, c.req.param('id'));
    if (!original) {
      return c.json({ error: 'Pembayaran tidak ditemukan.' }, 404);
    }
    if (original.entryKind !== 'normal') {
      return c.json({ error: 'Entri reversal tidak dapat dibatalkan lagi.' }, 400);
    }
    const existing = db.select().from(payments).where(eq(payments.reversesPaymentId, original.id)).get();
    if (existing) {
      return c.json(serializePayment(db, existing), 200);
    }

    const originalAllocations = db.select().from(paymentAllocations)
      .where(eq(paymentAllocations.paymentId, original.id))
      .orderBy(asc(paymentAllocations.id))
      .all();
    const now = new Date();
    const reversal = db.transaction((tx) => {
      const payment = tx.insert(payments).values({
        householdId: original.householdId,
        paidOn: localDateString(now),
        monthsCount: original.monthsCount,
        amountSen: -original.amountSen,
        method: original.method,
        accountId: original.accountId,
        entryKind: 'reversal',
        reversesPaymentId: original.id,
        idempotencyKey: null,
        recordedBy: c.get('user').id,
        createdAt: now.toISOString()
      }).returning().get();
      for (const allocation of originalAllocations) {
        tx.insert(paymentAllocations).values({
          paymentId: payment.id,
          billMonth: allocation.billMonth,
          amountSen: -allocation.amountSen,
          isOpeningArrears: allocation.isOpeningArrears
        }).run();
      }
      return payment;
    });
    return c.json(serializePayment(db, reversal), 201);
  });

  api.get('/sender-aliases', (c) => {
    const rows = db.select().from(senderAliases).orderBy(asc(senderAliases.senderName)).all();
    return c.json(rows.map((row) => ({
      id: row.id,
      sender_name: row.senderName,
      household_id: row.householdId,
      created_at: row.createdAt
    })));
  });

  api.get('/bank-transactions/manual', (c) => {
    const rows = db.select().from(bankTxMatches)
      .where(eq(bankTxMatches.status, 'manual'))
      .orderBy(desc(bankTxMatches.txDate), desc(bankTxMatches.id))
      .all();
    return c.json(rows.map((row) => serializeBankTxMatch(db, row)));
  });

  api.post('/bank-imports', async (c) => {
    const body = await parseJson(c.req.raw);
    const input = bankImportPayloadFromBody(body);
    if (!input.ok) {
      return c.json({ error: input.error }, 400);
    }

    try {
      const now = new Date().toISOString();
      const result = db.transaction((tx) => {
        let autoCount = 0;
        let manualCount = 0;
        let duplicateCount = 0;
        const autoRows = [];
        const manualRows = [];
        const settingsValues = readSettings(tx);

        for (const row of input.value.rows) {
          const existing = tx.select({ id: bankTxMatches.id }).from(bankTxMatches)
            .where(eq(bankTxMatches.dedupeKey, row.dedupeKey))
            .get();
          if (existing) {
            duplicateCount += 1;
            continue;
          }

          const expectedBookMonth = bookMonth(row.txDate, {
            billingOpenDay: settingsValues.billing_open_day,
            bookCutoffDay: settingsValues.book_cutoff_day
          });
          if (row.bookMonth !== expectedBookMonth) {
            throw new Error('Konteks impor kedaluwarsa. Ulangi preview CSV sebelum menyimpan.');
          }

          if (row.classification === 'auto') {
            const household = findHousehold(tx, String(row.householdId));
            if (!household) {
              throw new Error('Rumah untuk pencocokan otomatis tidak ditemukan.');
            }
            if (!validAutoImportAtCommit(household, row, settingsValues.monthly_fee_sen)) {
              throw new Error('Konteks impor kedaluwarsa. Ulangi preview CSV sebelum menyimpan.');
            }
            const payment = createBankPayment(tx, household, {
              paidOn: row.txDate,
              monthsCount: row.monthsCount as number,
              amountSen: row.amountSen,
              dedupeKey: row.dedupeKey
            }, c.get('user').id);
            const match = tx.insert(bankTxMatches).values({
              dedupeKey: row.dedupeKey,
              txDate: row.txDate,
              amountSen: row.amountSen,
              bookMonth: row.bookMonth,
              status: 'auto',
              matchReason: row.matchReason,
              householdId: household.id,
              monthsCount: row.monthsCount,
              paymentId: payment.id,
              createdAt: now,
              resolvedAt: now
            }).returning().get();
            autoRows.push(serializeBankTxMatch(tx, match));
            autoCount += 1;
          } else {
            if (row.householdId !== null && !findHousehold(tx, String(row.householdId))) {
              throw new Error('Rumah kandidat pada antrean manual tidak ditemukan.');
            }
            const match = tx.insert(bankTxMatches).values({
              dedupeKey: row.dedupeKey,
              txDate: row.txDate,
              amountSen: row.amountSen,
              bookMonth: row.bookMonth,
              status: 'manual',
              matchReason: row.matchReason,
              householdId: row.householdId,
              monthsCount: null,
              paymentId: null,
              createdAt: now,
              resolvedAt: null
            }).returning().get();
            manualRows.push(serializeBankTxMatch(tx, match));
            manualCount += 1;
          }
        }

        const importRow = tx.insert(bankImports).values({
          autoCount,
          manualCount,
          duplicateCount,
          pendingCount: input.value.pendingCount,
          discardedCount: input.value.discardedCount,
          importedBy: c.get('user').id,
          createdAt: now
        }).returning().get();

        return {
          import_id: importRow.id,
          auto_count: autoCount,
          manual_count: manualCount,
          duplicate_count: duplicateCount,
          pending_count: input.value.pendingCount,
          discarded_count: input.value.discardedCount,
          auto: autoRows,
          manual: manualRows
        };
      });

      return c.json(result, result.auto_count + result.manual_count === 0 ? 200 : 201);
    } catch (error) {
      return c.json({ error: error instanceof Error ? error.message : 'Impor mutasi tidak dapat disimpan.' }, 400);
    }
  });

  api.post('/bank-transactions/:id/confirm', async (c) => {
    const match = findBankTxMatch(db, c.req.param('id'));
    if (!match) {
      return c.json({ error: 'Transaksi bank tidak ditemukan.' }, 404);
    }
    if (match.status !== 'manual') {
      return c.json({ error: 'Transaksi bank ini sudah selesai diproses.' }, 400);
    }
    const body = await parseJson(c.req.raw);
    const input = bankManualConfirmFromBody(body);
    if (!input.ok) {
      return c.json({ error: input.error }, 400);
    }
    const household = findHousehold(db, String(input.value.householdId));
    if (!household) {
      return c.json({ error: 'Kavling tidak ditemukan.' }, 404);
    }

    try {
      const now = new Date().toISOString();
      const payment = db.transaction((tx) => {
        const created = createBankPayment(tx, household, {
          paidOn: match.txDate,
          monthsCount: input.value.monthsCount,
          amountSen: match.amountSen,
          dedupeKey: match.dedupeKey
        }, c.get('user').id);
        tx.update(bankTxMatches).set({
          status: 'confirmed',
          householdId: household.id,
          monthsCount: input.value.monthsCount,
          paymentId: created.id,
          resolvedAt: now
        }).where(eq(bankTxMatches.id, match.id)).run();
        if (input.value.senderName) {
          tx.insert(senderAliases).values({
            senderName: input.value.senderName,
            householdId: household.id,
            createdAt: now
          }).onConflictDoNothing().run();
        }
        return created;
      });
      return c.json(serializePayment(db, payment), 201);
    } catch (error) {
      return c.json({ error: error instanceof Error ? error.message : 'Transaksi manual tidak dapat dikonfirmasi.' }, 400);
    }
  });

  api.post('/bank-transactions/:id/not-iuran', (c) => {
    const match = findBankTxMatch(db, c.req.param('id'));
    if (!match) {
      return c.json({ error: 'Transaksi bank tidak ditemukan.' }, 404);
    }
    if (match.status !== 'manual') {
      return c.json({ error: 'Transaksi bank ini sudah selesai diproses.' }, 400);
    }
    db.delete(bankTxMatches).where(eq(bankTxMatches.id, match.id)).run();
    return c.json({ ok: true });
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


  api.get('/users', (c) => {
    const rows = db.select().from(users).orderBy(asc(users.username)).all();
    return c.json(rows.map(serializeUser));
  });

  api.post('/users', async (c) => {
    if (!userMutationRequestAllowed(c)) {
      return c.json({ error: 'Permintaan tidak diizinkan.' }, 403);
    }
    if (!isJsonContentType(c.req.header('content-type'))) {
      return c.json({ error: 'Format permintaan tidak didukung.' }, 415);
    }
    if (isDemoMode(db)) {
      return c.json({ error: 'Kelola akun tidak tersedia di mode demo.' }, 403);
    }
    const body = await parseJson(c.req.raw);
    const allowed = new Set(['username', 'displayName', 'role', 'passphrase']);
    if (Object.keys(body).some((key) => !allowed.has(key))) {
      return c.json({ error: 'Field user tidak dikenal.' }, 400);
    }
    if (typeof body.username !== 'string' || typeof body.displayName !== 'string'
      || typeof body.passphrase !== 'string'
      || (body.role !== 'bendahara' && body.role !== 'rt' && body.role !== 'viewer')) {
      return c.json({ error: 'Body harus berisi username, displayName, role, dan passphrase yang valid.' }, 400);
    }
    const outcome = await createUserAccount(db, c.get('user').id, {
      username: body.username,
      displayName: body.displayName,
      role: body.role,
      passphrase: body.passphrase
    });
    return userOutcomeResponse(c, outcome, 201);
  });

  api.patch('/users/:id', async (c) => {
    if (!userMutationRequestAllowed(c)) {
      return c.json({ error: 'Permintaan tidak diizinkan.' }, 403);
    }
    if (!isJsonContentType(c.req.header('content-type'))) {
      return c.json({ error: 'Format permintaan tidak didukung.' }, 415);
    }
    if (isDemoMode(db)) {
      return c.json({ error: 'Kelola akun tidak tersedia di mode demo.' }, 403);
    }
    const targetId = Number(c.req.param('id'));
    if (!Number.isInteger(targetId) || targetId <= 0) {
      return c.json({ error: 'User tidak ditemukan.' }, 404);
    }
    const body = await parseJson(c.req.raw);
    const allowed = new Set(['role', 'isActive']);
    if (Object.keys(body).some((key) => !allowed.has(key)) || (!('role' in body) && !('isActive' in body))) {
      return c.json({ error: 'PATCH user hanya boleh mengubah role dan/atau isActive.' }, 400);
    }
    if (('role' in body && body.role !== 'bendahara' && body.role !== 'rt' && body.role !== 'viewer')
      || ('isActive' in body && typeof body.isActive !== 'boolean')) {
      return c.json({ error: 'Nilai role atau isActive tidak valid.' }, 400);
    }
    const outcome = patchUserAccount(db, c.get('user').id, targetId, {
      role: 'role' in body ? body.role as 'bendahara' | 'rt' | 'viewer' : undefined,
      isActive: 'isActive' in body ? body.isActive as boolean : undefined
    });
    return userOutcomeResponse(c, outcome);
  });

  api.post('/users/:id/reset-passphrase', async (c) => {
    if (!userMutationRequestAllowed(c)) {
      return c.json({ error: 'Permintaan tidak diizinkan.' }, 403);
    }
    if (!isJsonContentType(c.req.header('content-type'))) {
      return c.json({ error: 'Format permintaan tidak didukung.' }, 415);
    }
    if (isDemoMode(db)) {
      return c.json({ error: 'Kelola akun tidak tersedia di mode demo.' }, 403);
    }
    const targetId = Number(c.req.param('id'));
    if (!Number.isInteger(targetId) || targetId <= 0) {
      return c.json({ error: 'User tidak ditemukan.' }, 404);
    }
    const body = await parseJson(c.req.raw);
    if (Object.keys(body).length !== 1 || typeof body.newPassphrase !== 'string') {
      return c.json({ error: 'Body harus hanya berisi newPassphrase.' }, 400);
    }
    const outcome = await resetUserPassphrase(db, c.get('user').id, targetId, body.newPassphrase);
    return userOutcomeResponse(c, outcome);
  });

  return api;
}

const maxReceiptBytes = 2 * 1024 * 1024;
const maxReceiptRequestBytes = maxReceiptBytes + 64 * 1024;
const maxReportLogoBytes = 1024 * 1024;
const maxReportLogoRequestBytes = maxReportLogoBytes + 64 * 1024;

class RequestTooLargeError extends Error {}

async function readLimitedRequestBody(request: Request, maxBytes: number): Promise<Buffer> {
  const contentLength = Number(request.headers.get('content-length') ?? '0');
  if (contentLength > maxBytes) {
    throw new RequestTooLargeError();
  }
  if (!request.body) {
    return Buffer.alloc(0);
  }
  const reader = request.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new RequestTooLargeError();
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
}

type UploadedFile = {
  size: number;
  type: string;
  arrayBuffer: () => Promise<ArrayBuffer>;
};

function isUploadedFile(value: unknown): value is UploadedFile {
  return typeof value === 'object' && value !== null
    && typeof (value as UploadedFile).size === 'number'
    && typeof (value as UploadedFile).type === 'string'
    && typeof (value as UploadedFile).arrayBuffer === 'function';
}

function reportLogoSlot(side: string): 'logo_left' | 'logo_right' | null {
  if (side === 'left') {
    return 'logo_left';
  }
  if (side === 'right') {
    return 'logo_right';
  }
  return null;
}

function reportLogoSizeError(bytes: number): string {
  const megaBytes = (bytes / (1024 * 1024)).toLocaleString('id-ID', { maximumFractionDigits: 1 });
  return `File ${megaBytes} MB terlalu besar. Pilih gambar maksimal 1 MB.`;
}

function validatedLogoMime(image: Buffer, declaredType: string): 'image/jpeg' | 'image/png' | 'image/webp' | null {
  const receiptMime = validatedReceiptMime(image, declaredType);
  if (receiptMime) {
    return receiptMime;
  }
  const webp = image.length >= 12
    && image[0] === 0x52 && image[1] === 0x49 && image[2] === 0x46 && image[3] === 0x46
    && image[8] === 0x57 && image[9] === 0x45 && image[10] === 0x42 && image[11] === 0x50;
  return webp && declaredType === 'image/webp' ? 'image/webp' : null;
}

function validatedReceiptMime(image: Buffer, declaredType: string): 'image/jpeg' | 'image/png' | null {
  const jpeg = image.length >= 3 && image[0] === 0xff && image[1] === 0xd8 && image[2] === 0xff;
  const png = image.length >= 8
    && image[0] === 0x89 && image[1] === 0x50 && image[2] === 0x4e && image[3] === 0x47
    && image[4] === 0x0d && image[5] === 0x0a && image[6] === 0x1a && image[7] === 0x0a;
  if (jpeg && (declaredType === 'image/jpeg' || declaredType === 'image/jpg')) {
    return 'image/jpeg';
  }
  if (png && declaredType === 'image/png') {
    return 'image/png';
  }
  return null;
}

function monthlyReportSettings(db: AppDatabase) {
  const values = readSettings(db);
  return {
    billingOpenDay: values.billing_open_day,
    bookCutoffDay: values.book_cutoff_day,
    dueDay: values.due_day,
    monthlyFeeSen: values.monthly_fee_sen,
    treasurerName: values.treasurer_name,
    deputyName: values.deputy_name,
    chairmanName: values.ketua_rt_name,
    reportKopLines: [values.report_kop_line_1, values.report_kop_line_2, values.report_kop_line_3, values.report_kop_line_4],
    reportTitleName: values.report_title_name
  };
}

function reportPlaceFromQuery(value: string | undefined): { ok: true; value: string } | { ok: false; error: string } {
  const place = (value ?? '').trim();
  if (place.length > 80) {
    return { ok: false, error: 'Tempat cetak maksimal 80 karakter.' };
  }
  return { ok: true, value: place };
}

function monthlyReportErrorResponse(c: Context, error: unknown) {
  const message = error instanceof Error ? error.message : '';
  if (message.startsWith('MONTHLY_REPORT_')) {
    return c.json({ error: 'Laporan tidak konsisten. Periksa data kas sebelum mengekspor.' }, 500);
  }
  return c.json({ error: message || 'Laporan bulanan tidak dapat dihitung.' }, 400);
}

function publicAccountName(accountId: string): string {
  if (accountId === 'bca') {
    return 'Rekening BCA';
  }
  if (accountId === 'cash') {
    return 'Cash';
  }
  return accountId;
}

function cashServiceResponse(c: Context, error: unknown, fallback: string) {
  if (error instanceof CashServiceError) {
    return c.json({ error: error.message }, error.status as 400);
  }
  return c.json({ error: fallback }, 400);
}

type PaymentRow = typeof payments.$inferSelect;
type PaymentAllocationRow = typeof paymentAllocations.$inferSelect;
type HouseholdRow = typeof households.$inferSelect;

type PaymentInput = {
  householdId: number;
  paidOn: string;
  monthsCount: number;
  method: 'transfer' | 'cash';
  accountId: string;
  idempotencyKey: string | null;
};

function paymentInputFromBody(body: Record<string, unknown>, requireAccountFields: boolean):
  { ok: true; value: PaymentInput } | { ok: false; error: string } {
  const householdId = body.household_id;
  const paidOn = body.paid_on;
  const monthsCount = body.months_count;
  if (typeof householdId !== 'number' || !Number.isInteger(householdId)) {
    return { ok: false, error: 'Rumah wajib dipilih.' };
  }
  if (typeof paidOn !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(paidOn)) {
    return { ok: false, error: 'Tanggal pembayaran harus memakai format YYYY-MM-DD.' };
  }
  if (typeof monthsCount !== 'number' || !Number.isInteger(monthsCount) || monthsCount < 1 || monthsCount > 12) {
    return { ok: false, error: 'Jumlah bulan harus berupa integer 1 sampai 12.' };
  }

  let method: 'transfer' | 'cash' = 'transfer';
  let accountId = '';
  if (requireAccountFields) {
    if (body.method !== 'transfer' && body.method !== 'cash') {
      return { ok: false, error: 'Metode pembayaran harus transfer atau cash.' };
    }
    if (typeof body.account_id !== 'string' || body.account_id === '') {
      return { ok: false, error: 'Akun pembayaran wajib dipilih.' };
    }
    method = body.method;
    accountId = body.account_id;
  }

  const idempotencyKey = body.idempotency_key;
  if (idempotencyKey !== undefined && (typeof idempotencyKey !== 'string' || idempotencyKey.length > 128)) {
    return { ok: false, error: 'Idempotency key tidak valid.' };
  }

  return {
    ok: true,
    value: {
      householdId,
      paidOn,
      monthsCount,
      method,
      accountId,
      idempotencyKey: typeof idempotencyKey === 'string' && idempotencyKey !== '' ? idempotencyKey : null
    }
  };
}

function allocationPlanFor(db: AppDatabase, household: HouseholdRow, input: Pick<PaymentInput, 'paidOn' | 'monthsCount'>) {
  const settingsValues = readSettings(db);
  return allocatePayment({
    household: {
      billingStartMonth: household.billingStartMonth,
      openingArrearsMonths: household.openingArrearsMonths
    },
    paidOn: input.paidOn,
    monthsCount: input.monthsCount,
    existingAllocations: allocationsForHousehold(db, household.id).map((row) => ({
      billMonth: row.billMonth,
      amountSen: row.amountSen,
      isOpeningArrears: row.isOpeningArrears
    })),
    settings: {
      billingOpenDay: settingsValues.billing_open_day,
      bookCutoffDay: settingsValues.book_cutoff_day,
      monthlyFeeSen: settingsValues.monthly_fee_sen
    }
  });
}

function serializeAllocationPlan(plan: ReturnType<typeof allocatePayment>) {
  return plan.map((allocation) => ({
    bill_month: allocation.billMonth,
    amount_sen: allocation.amountSen,
    is_opening_arrears: allocation.isOpeningArrears
  }));
}

function allocationsForHousehold(db: AppDatabase, householdId: number, asOfDate?: string): PaymentAllocationRow[] {
  const paymentIds = db.select({ id: payments.id, paidOn: payments.paidOn }).from(payments)
    .where(eq(payments.householdId, householdId))
    .all()
    .filter((row) => asOfDate === undefined || row.paidOn <= asOfDate)
    .map((row) => row.id);
  if (paymentIds.length === 0) {
    return [];
  }
  return db.select().from(paymentAllocations)
    .where(inArray(paymentAllocations.paymentId, paymentIds))
    .orderBy(asc(paymentAllocations.id))
    .all();
}


function lastReminderAtFor(db: AppDatabase, householdId: number): string | null {
  const rows = db.select({ createdAt: waReminders.createdAt, kind: waReminders.kind }).from(waReminders)
    .where(eq(waReminders.householdId, householdId))
    .all();
  let latest: string | null = null;
  for (const row of rows) {
    if (row.kind === 'reminder' && (latest === null || row.createdAt > latest)) {
      latest = row.createdAt;
    }
  }
  return latest;
}

function findPayment(db: AppDatabase, idValue: string): PaymentRow | null {
  if (!/^\d+$/.test(idValue)) {
    return null;
  }
  return db.select().from(payments).where(eq(payments.id, Number(idValue))).get() ?? null;
}

function listPayments(db: AppDatabase) {
  return db.select().from(payments)
    .orderBy(desc(payments.id))
    .all()
    .map((row) => serializePayment(db, row));
}

function serializePayment(db: AppDatabase, row: PaymentRow) {
  const household = db.select().from(households).where(eq(households.id, row.householdId)).get();
  const account = db.select().from(accounts).where(eq(accounts.id, row.accountId)).get();
  const recorder = db.select().from(users).where(eq(users.id, row.recordedBy)).get();
  const reversedBy = db.select({ id: payments.id }).from(payments).where(eq(payments.reversesPaymentId, row.id)).get();
  const allocationRows = db.select().from(paymentAllocations)
    .where(eq(paymentAllocations.paymentId, row.id))
    .orderBy(asc(paymentAllocations.id))
    .all();
  return {
    id: row.id,
    household_id: row.householdId,
    household_label: household?.label ?? '?',
    head_name: household?.headName ?? '',
    wa_phone: household?.waPhone ?? null,
    paid_on: row.paidOn,
    months_count: row.monthsCount,
    amount_sen: row.amountSen,
    method: row.method,
    account_id: row.accountId,
    account_name: account?.name ?? row.accountId,
    entry_kind: row.entryKind,
    reverses_payment_id: row.reversesPaymentId,
    reversed_by_payment_id: reversedBy?.id ?? null,
    recorded_by: row.recordedBy,
    recorded_by_username: recorder?.username ?? '',
    created_at: row.createdAt,
    allocations: allocationRows.map((allocation) => ({
      bill_month: allocation.billMonth,
      amount_sen: allocation.amountSen,
      is_opening_arrears: allocation.isOpeningArrears
    }))
  };
}

type BankTxMatchRow = typeof bankTxMatches.$inferSelect;

type BankImportRowInput = {
  dedupeKey: string;
  txDate: string;
  amountSen: number;
  bookMonth: string;
  classification: 'auto' | 'manual';
  matchReason: string;
  householdId: number | null;
  monthsCount: number | null;
};

type BankImportPayloadInput = {
  rows: BankImportRowInput[];
  pendingCount: number;
  discardedCount: number;
};

function bankImportPayloadFromBody(body: Record<string, unknown>):
  { ok: true; value: BankImportPayloadInput } | { ok: false; error: string } {
  if (!Array.isArray(body.rows)) {
    return { ok: false, error: 'Payload impor harus berisi daftar baris.' };
  }
  if (body.rows.length > 5000) {
    return { ok: false, error: 'Payload impor terlalu besar.' };
  }
  const pendingCount = body.pending_count;
  const discardedCount = body.discarded_count;
  if (!Number.isInteger(pendingCount) || (pendingCount as number) < 0 || !Number.isInteger(discardedCount) || (discardedCount as number) < 0) {
    return { ok: false, error: 'Ringkasan pending/dibuang tidak valid.' };
  }

  const rows: BankImportRowInput[] = [];
  for (const rawRow of body.rows) {
    if (!rawRow || typeof rawRow !== 'object') {
      return { ok: false, error: 'Baris impor tidak valid.' };
    }
    const row = rawRow as Record<string, unknown>;
    const dedupeKey = row.dedupe_key;
    const txDate = row.tx_date;
    const amountSen = row.amount_sen;
    const bookMonth = row.book_month;
    const classification = row.classification;
    const matchReason = row.match_reason;
    const householdId = row.household_id;
    const monthsCount = row.months_count;

    if (typeof dedupeKey !== 'string' || !/^[a-f0-9]{64}$/.test(dedupeKey)) {
      return { ok: false, error: 'Kunci deduplikasi transaksi tidak valid.' };
    }
    if (typeof txDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(txDate)) {
      return { ok: false, error: 'Tanggal transaksi impor tidak valid.' };
    }
    if (typeof amountSen !== 'number' || !Number.isInteger(amountSen) || amountSen <= 0) {
      return { ok: false, error: 'Nominal transaksi impor harus berupa integer sen positif.' };
    }
    if (typeof bookMonth !== 'string' || !isValidMonth(bookMonth)) {
      return { ok: false, error: 'Bulan buku transaksi impor tidak valid.' };
    }
    if (classification !== 'auto' && classification !== 'manual') {
      return { ok: false, error: 'Klasifikasi transaksi impor tidak valid.' };
    }
    if (typeof matchReason !== 'string' || matchReason.length > 64) {
      return { ok: false, error: 'Alasan pencocokan transaksi tidak valid.' };
    }
    if (householdId !== null && (typeof householdId !== 'number' || !Number.isInteger(householdId))) {
      return { ok: false, error: 'Rumah pada transaksi impor tidak valid.' };
    }
    if (monthsCount !== null && (typeof monthsCount !== 'number' || !Number.isInteger(monthsCount) || monthsCount < 1 || monthsCount > 12)) {
      return { ok: false, error: 'Jumlah bulan pada transaksi impor tidak valid.' };
    }
    if (classification === 'auto' && (householdId === null || monthsCount === null)) {
      return { ok: false, error: 'Transaksi otomatis harus memiliki rumah dan jumlah bulan.' };
    }
    if (classification === 'auto' && !['unique-code', 'transfer-note', 'sender-alias'].includes(matchReason)) {
      return { ok: false, error: 'Alasan pencocokan otomatis tidak valid.' };
    }
    if (classification === 'manual' && !['unique-code-remainder', 'rounded-amount'].includes(matchReason)) {
      return { ok: false, error: 'Alasan antrean manual tidak valid.' };
    }

    rows.push({
      dedupeKey,
      txDate,
      amountSen,
      bookMonth,
      classification,
      matchReason,
      householdId: householdId as number | null,
      monthsCount: monthsCount as number | null
    });
  }

  return {
    ok: true,
    value: {
      rows,
      pendingCount: pendingCount as number,
      discardedCount: discardedCount as number
    }
  };
}

function bankManualConfirmFromBody(body: Record<string, unknown>):
  { ok: true; value: { householdId: number; monthsCount: number; senderName: string | null } } | { ok: false; error: string } {
  const householdId = body.household_id;
  const monthsCount = body.months_count;
  const senderName = body.sender_name;
  if (typeof householdId !== 'number' || !Number.isInteger(householdId)) {
    return { ok: false, error: 'Rumah wajib dipilih.' };
  }
  if (typeof monthsCount !== 'number' || !Number.isInteger(monthsCount) || monthsCount < 1 || monthsCount > 12) {
    return { ok: false, error: 'Jumlah bulan harus berupa integer 1 sampai 12.' };
  }
  if (senderName !== undefined && senderName !== null && (typeof senderName !== 'string' || senderName.length > 120)) {
    return { ok: false, error: 'Nama pengirim tidak valid.' };
  }
  const normalizedSender = typeof senderName === 'string' && senderName.trim() !== ''
    ? normalizeSenderName(senderName)
    : null;
  return { ok: true, value: { householdId, monthsCount, senderName: normalizedSender } };
}

function findBankTxMatch(db: AppDatabase, idValue: string): BankTxMatchRow | null {
  if (!/^\d+$/.test(idValue)) {
    return null;
  }
  return db.select().from(bankTxMatches).where(eq(bankTxMatches.id, Number(idValue))).get() ?? null;
}

function serializeBankTxMatch(db: AppDatabase, row: BankTxMatchRow) {
  const household = row.householdId === null
    ? null
    : db.select().from(households).where(eq(households.id, row.householdId)).get();
  return {
    id: row.id,
    dedupe_key: row.dedupeKey,
    tx_date: row.txDate,
    amount_sen: row.amountSen,
    book_month: row.bookMonth,
    status: row.status,
    match_reason: row.matchReason,
    household_id: row.householdId,
    household_label: household?.label ?? null,
    months_count: row.monthsCount,
    payment_id: row.paymentId,
    created_at: row.createdAt,
    resolved_at: row.resolvedAt
  };
}

function validAutoImportAtCommit(household: HouseholdRow, row: BankImportRowInput, monthlyFeeSen: number): boolean {
  if (row.monthsCount === null) {
    return false;
  }
  if (row.matchReason === 'unique-code') {
    const rupiah = Math.floor(row.amountSen / 100);
    const lastThreeDigits = rupiah % 1000;
    if (lastThreeDigits !== household.uniqueCode) {
      return false;
    }
    return exactMonths(row.amountSen - lastThreeDigits * 100, monthlyFeeSen) === row.monthsCount;
  }
  const roundedSen = Math.floor(row.amountSen / 100_000) * 100_000;
  return exactMonths(roundedSen, monthlyFeeSen) === row.monthsCount;
}

function exactMonths(amountSen: number, monthlyFeeSen: number): number | null {
  if (amountSen <= 0 || monthlyFeeSen <= 0 || amountSen % monthlyFeeSen !== 0) {
    return null;
  }
  const months = amountSen / monthlyFeeSen;
  return months >= 1 && months <= 12 ? months : null;
}

function createBankPayment(
  db: AppDatabase,
  household: HouseholdRow,
  input: { paidOn: string; monthsCount: number; amountSen: number; dedupeKey: string },
  userId: number
): PaymentRow {
  const plan = allocationPlanFor(db, household, { paidOn: input.paidOn, monthsCount: input.monthsCount });
  const payment = db.insert(payments).values({
    householdId: household.id,
    paidOn: input.paidOn,
    monthsCount: input.monthsCount,
    amountSen: input.amountSen,
    method: 'transfer',
    accountId: 'bca',
    entryKind: 'normal',
    reversesPaymentId: null,
    idempotencyKey: `bca:${input.dedupeKey}`,
    recordedBy: userId,
    createdAt: new Date().toISOString()
  }).returning().get();
  for (const allocation of plan) {
    db.insert(paymentAllocations).values({
      paymentId: payment.id,
      billMonth: allocation.billMonth,
      amountSen: allocation.amountSen,
      isOpeningArrears: allocation.isOpeningArrears
    }).run();
  }
  return payment;
}

function localDateString(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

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

function userMutationRequestAllowed(c: Context): boolean {
  return c.req.header('sec-fetch-site')?.toLowerCase() !== 'cross-site'
    && c.req.header('x-kasrt-request') === 'users';
}

function userOutcomeResponse(c: Context, outcome: Awaited<ReturnType<typeof createUserAccount>>, successStatus = 200) {
  if (outcome.status === 'ok') {
    return c.json(outcome.user ? { user: outcome.user } : { ok: true }, successStatus as 200 | 201);
  }
  if (outcome.status === 'unauthorized') {
    return c.json({ error: 'Sesi tidak valid. Silakan masuk kembali.' }, 401);
  }
  if (outcome.status === 'not-found') {
    return c.json({ error: 'User tidak ditemukan.' }, 404);
  }
  if (outcome.status === 'duplicate') {
    return c.json({ error: 'Username sudah digunakan.' }, 409);
  }
  if (outcome.status === 'last-bendahara') {
    return c.json({ error: 'Minimal satu Bendahara aktif harus tersisa.' }, 409);
  }
  return c.json({ error: outcome.error }, 400);
}

function isJsonContentType(contentType: string | undefined): boolean {
  return contentType?.split(';')[0]?.trim().toLowerCase() === 'application/json';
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
  const user = db.select().from(users).where(eq(users.id, session.userId)).get();
  return user?.isActive ? user : null;
}

type SessionMaterial = {
  token: string;
  tokenHash: string;
  userId: number;
  expiresAt: string;
  createdAt: string;
};

function createSessionMaterial(userId: number): SessionMaterial {
  const token = randomBytes(32).toString('base64url');
  const now = new Date();
  const expiresAt = new Date(now.getTime() + sessionMaxAgeSeconds * 1000);
  return {
    token,
    tokenHash: hashToken(token),
    userId,
    expiresAt: expiresAt.toISOString(),
    createdAt: now.toISOString()
  };
}

function createSession(
  c: Context,
  db: AppDatabase,
  userId: number
) {
  const session = createSessionMaterial(userId);
  db.insert(sessions).values(session).run();
  setSessionCookie(c, session.token);
}

function setSessionCookie(c: Context, token: string) {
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
    const forwardedFor = c.req.header('x-forwarded-for');
    const hops = forwardedFor?.split(',') ?? [];
    return hops[hops.length - 1]?.trim() || remoteAddress;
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

function isDemoMode(db: AppDatabase): boolean {
  const row = db.select({ value: settings.value }).from(settings).where(eq(settings.key, 'demo_mode')).get();
  return row?.value === '1';
}

function isTrustedProxy(remoteAddress: string): boolean {
  return (process.env.TRUST_PROXY_IPS ?? '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean)
    .includes(remoteAddress);
}

function objectBodyOrEmpty(body: unknown): Record<string, unknown> {
  return body && typeof body === 'object' && !Array.isArray(body) ? body as Record<string, unknown> : {};
}

function parseJsonBuffer(buffer: Buffer): Record<string, unknown> {
  try {
    return objectBodyOrEmpty(JSON.parse(buffer.toString('utf8')));
  } catch {
    return {};
  }
}

async function parseJson(request: Request): Promise<Record<string, unknown>> {
  try {
    return objectBodyOrEmpty(await request.json());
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
  'ketua_rt_name',
  'report_kop_line_1',
  'report_kop_line_2',
  'report_kop_line_3',
  'report_kop_line_4',
  'report_title_name',
  'wa_reminder_template'
] as const;

type NumericSettingKey = typeof numericSettingKeys[number];
type StringSettingKey = typeof stringSettingKeys[number];
type SettingsValues = Partial<Record<NumericSettingKey, number> & Record<StringSettingKey, string>>;

const stringSettingMaxLength: Partial<Record<StringSettingKey, number>> = {
  ketua_rt_name: 80,
  report_kop_line_1: 60,
  report_kop_line_2: 60,
  report_kop_line_3: 60,
  report_kop_line_4: 60,
  report_title_name: 60
};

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
    ketua_rt_name: values.ketua_rt_name ?? '',
    report_kop_line_1: values.report_kop_line_1 ?? '',
    report_kop_line_2: values.report_kop_line_2 ?? '',
    report_kop_line_3: values.report_kop_line_3 ?? '',
    report_kop_line_4: values.report_kop_line_4 ?? '',
    report_title_name: values.report_title_name ?? '',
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
      const maxLength = stringSettingMaxLength[key as StringSettingKey];
      if (maxLength !== undefined && value.length > maxLength) {
        return { ok: false, error: `${key} maksimal ${maxLength} karakter.` };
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
