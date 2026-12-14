import { readFileSync } from 'node:fs';
import {
  expect,
  test,
  request as playwrightRequest,
  type APIRequestContext,
  type Browser,
  type BrowserContext,
  type Page
} from '@playwright/test';

const baseUrl = 'http://127.0.0.1:4177';
const adminPassphrase = 'passphrase-e2e-fiktif';

const roleCredentials = {
  bendahara: { username: 'bendahara', passphrase: adminPassphrase },
  rt: { username: 'e2e.rt', passphrase: 'passphrase-e2e-rt-fiktif' },
  viewer: { username: 'e2e.viewer', passphrase: 'passphrase-e2e-viewer-fiktif' }
} as const;
type RoleName = keyof typeof roleCredentials;
type ViewportKind = 'desktop' | 'mobile';

const sentinel = {
  headName: 'SENTINEL_E2E_NAMA_KK_FIKTIF',
  waPhone: '081299900011',
  accountNo: 'SENTINEL_E2E_NO_REKENING_FIKTIF',
  accountName: 'SENTINEL_E2E_NAMA_PEMILIK_REKENING_FIKTIF',
  treasurer: 'Bendahara Fiktif SENTINEL_E2E_PENANDATANGAN',
  deputy: 'Wakil Fiktif SENTINEL_E2E_PENANDATANGAN',
  description: 'SENTINEL_E2E_DESKRIPSI_BEBAS_FIKTIF',
  category: 'SENTINEL_E2E_KATEGORI_PUBLIK_FIKTIF'
};
const forbiddenSentinels = [
  sentinel.headName,
  sentinel.waPhone,
  sentinel.accountNo,
  sentinel.accountName,
  sentinel.treasurer,
  sentinel.deputy,
  sentinel.description
];

const expectedMenus: Record<RoleName, string[]> = {
  bendahara: ['Ringkasan', 'Rumah', 'Pembayaran', 'Kas', 'Laporan', 'Tunggakan', 'Pengaturan', 'Impor', 'Akun saya'],
  rt: ['Ringkasan', 'Rumah', 'Pembayaran', 'Kas', 'Laporan', 'Tunggakan', 'Pengaturan', 'Akun saya'],
  viewer: ['Ringkasan', 'Laporan', 'Akun saya']
};

let adminCookie = '';
let reportMonth = '';

function adminHeaders(extra: Record<string, string> = {}) {
  return { cookie: adminCookie, ...extra };
}

test.beforeAll(async () => {
  const api = await playwrightRequest.newContext({ baseURL: baseUrl });
  try {
    const login = await api.post('/api/auth/login', {
      data: { username: 'bendahara', passphrase: adminPassphrase }
    });
    expect(login.status(), await login.text()).toBe(200);
    adminCookie = (login.headers()['set-cookie'] ?? '').split(';')[0];
    expect(adminCookie).toContain('kasrt_session=');
    await ensureRoleUsers(api);
    reportMonth = await seedSentinelFixture(api);
  } finally {
    await api.dispose();
  }
});

async function ensureRoleUsers(api: APIRequestContext) {
  const response = await api.get('/api/users', { headers: adminHeaders() });
  expect(response.status(), await response.text()).toBe(200);
  const rows = await response.json() as Array<{ username: string }>;
  for (const role of ['rt', 'viewer'] as const) {
    const credentials = roleCredentials[role];
    if (rows.some((row) => row.username === credentials.username)) {
      continue;
    }
    const created = await api.post('/api/users', {
      headers: adminHeaders({ 'x-kasrt-request': 'users' }),
      data: {
        username: credentials.username,
        displayName: role === 'rt' ? 'RT E2E Fiktif' : 'Viewer E2E Fiktif',
        role,
        passphrase: credentials.passphrase
      }
    });
    expect(created.status(), await created.text()).toBe(201);
  }
}

function todayString(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function currentBookMonth(date: string): string {
  const [year, month, day] = date.split('-').map(Number);
  const result = new Date(year, month - 1, 1);
  if (day > 24) {
    result.setMonth(result.getMonth() + 1);
  }
  return `${result.getFullYear()}-${String(result.getMonth() + 1).padStart(2, '0')}`;
}

async function seedSentinelFixture(api: APIRequestContext): Promise<string> {
  const settings = await api.put('/api/settings', {
    headers: adminHeaders(),
    data: {
      bca_account_no: sentinel.accountNo,
      bca_account_name: sentinel.accountName,
      treasurer_name: sentinel.treasurer,
      deputy_name: sentinel.deputy
    }
  });
  expect(settings.status(), await settings.text()).toBe(200);

  const openingResponse = await api.get('/api/cash-opening', { headers: adminHeaders() });
  expect(openingResponse.status(), await openingResponse.text()).toBe(200);
  const opening = await openingResponse.json() as { status: 'unconfigured' | 'confirmed'; month: string | null };
  let month = opening.month;
  if (opening.status === 'unconfigured') {
    month = '2026-01';
    const confirmed = await api.post('/api/cash-opening/confirm', {
      headers: adminHeaders(),
      data: { month, balances: { bca: 1_000_000_000, cash: 50_000_000 } }
    });
    expect(confirmed.status(), await confirmed.text()).toBe(201);
  }
  if (!month) {
    throw new Error('Bulan saldo awal fixture tidak tersedia.');
  }

  const categoriesResponse = await api.get('/api/expense-categories', { headers: adminHeaders() });
  expect(categoriesResponse.status(), await categoriesResponse.text()).toBe(200);
  const categories = await categoriesResponse.json() as Array<{ id: number; name: string }>;
  let categoryId = categories.find((row) => row.name === sentinel.category)?.id;
  if (categoryId === undefined) {
    const createdCategory = await api.post('/api/expense-categories', {
      headers: adminHeaders(),
      data: { name: sentinel.category }
    });
    expect(createdCategory.status(), await createdCategory.text()).toBe(201);
    categoryId = (await createdCategory.json() as { id: number }).id;
  }

  const householdsResponse = await api.get('/api/households', { headers: adminHeaders() });
  expect(householdsResponse.status(), await householdsResponse.text()).toBe(200);
  const households = await householdsResponse.json() as Array<{ label: string }>;
  if (!households.some((row) => row.label === '3I')) {
    const household = await api.post('/api/households', {
      headers: adminHeaders(),
      data: {
        house_number: 3,
        house_letter: 'I',
        head_name: sentinel.headName,
        wa_phone: sentinel.waPhone,
        billing_start_month: month,
        opening_arrears_months: 0
      }
    });
    expect(household.status(), await household.text()).toBe(201);
  }

  const reportExpense = await api.post('/api/cash-transactions', {
    headers: adminHeaders(),
    data: {
      txDate: `${month}-05`,
      kind: 'expense',
      accountId: 'bca',
      categoryId,
      description: sentinel.description,
      amountSen: 12_345_600,
      period: month,
      idempotencyKey: `e2e-role-sentinel-report-${month}`
    }
  });
  expect([200, 201], await reportExpense.text()).toContain(reportExpense.status());

  const today = todayString();
  const currentPeriod = currentBookMonth(today);
  const currentExpense = await api.post('/api/cash-transactions', {
    headers: adminHeaders(),
    data: {
      txDate: today,
      kind: 'expense',
      accountId: 'cash',
      categoryId,
      description: sentinel.description,
      amountSen: 1_234_500,
      period: currentPeriod,
      idempotencyKey: `e2e-role-sentinel-current-${currentPeriod}`
    }
  });
  expect([200, 201], await currentExpense.text()).toContain(currentExpense.status());
  return month;
}

async function loginAs(page: Page, role: RoleName) {
  const credentials = roleCredentials[role];
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Masuk ke Kas RT-ku', exact: true })).toBeVisible();
  await page.locator('#username').fill(credentials.username);
  await page.locator('#passphrase').fill(credentials.passphrase);
  const loginResponse = page.waitForResponse((response) => response.url().includes('/api/auth/login') && response.request().method() === 'POST');
  await page.getByRole('button', { name: 'Masuk', exact: true }).click();
  expect((await loginResponse).status()).toBe(200);
  await expect(page.getByRole('button', { name: 'Keluar', exact: true }).first()).toBeVisible();
}

async function authenticatedRolePage(browser: Browser, role: RoleName, viewportKind: ViewportKind): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({
    baseURL: baseUrl,
    storageState: { cookies: [], origins: [] },
    viewport: viewportKind === 'desktop' ? { width: 1280, height: 900 } : { width: 390, height: 844 },
    isMobile: viewportKind === 'mobile',
    hasTouch: viewportKind === 'mobile',
    acceptDownloads: true
  });
  const page = await context.newPage();
  await loginAs(page, role);
  return { context, page };
}

function normalizedLabels(labels: string[]): string[] {
  return labels.map((label) => label.replace(/\s+/g, ' ').trim()).filter(Boolean).sort();
}

async function desktopMenuLabels(page: Page): Promise<string[]> {
  await expect(page.locator('.side-nav')).toBeVisible();
  return normalizedLabels(await page.locator('.side-nav-group button').allInnerTexts());
}

async function mobileMenuLabels(page: Page): Promise<string[]> {
  const bottom = page.locator('.bottom-nav');
  await expect(bottom).toBeVisible();
  const direct = normalizedLabels(await bottom.locator('button').allInnerTexts())
    .filter((label) => label !== 'Lainnya');
  await bottom.getByRole('button', { name: 'Lainnya', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'Menu lainnya' });
  await expect(sheet).toBeVisible();
  const sheetLabels = normalizedLabels(await sheet.locator('.more-sheet-grid button').allInnerTexts());
  await sheet.getByRole('button', { name: 'Tutup', exact: true }).click();
  await expect(sheet).toBeHidden();
  return [...new Set([...direct, ...sheetLabels])].sort();
}

async function openNavPage(page: Page, label: string, viewportKind: ViewportKind) {
  if (viewportKind === 'desktop') {
    await page.locator('.side-nav').getByRole('button', { name: label, exact: true }).click();
    return;
  }
  const bottomButton = page.locator('.bottom-nav').getByRole('button', { name: label, exact: true });
  if (await bottomButton.count() > 0) {
    await bottomButton.click();
    return;
  }
  await page.locator('.bottom-nav').getByRole('button', { name: 'Lainnya', exact: true }).click();
  await page.getByRole('dialog', { name: 'Menu lainnya' }).getByRole('button', { name: label, exact: true }).click();
}

function expectForbiddenSentinelsAbsent(text: string, location: string) {
  for (const value of forbiddenSentinels) {
    expect(text, `${location} membocorkan ${value}`).not.toContain(value);
  }
}

async function assertRtReadOnlyPages(page: Page, viewportKind: ViewportKind) {
  await openNavPage(page, 'Rumah', viewportKind);
  await expect(page.getByRole('heading', { name: 'Data kavling dan status penghunian' })).toBeVisible();
  await expect(page.getByText(sentinel.headName, { exact: true }).first()).toBeVisible();
  await expect(page.getByText(sentinel.waPhone, { exact: true }).first()).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Tambah kavling', exact: true })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Impor CSV awal', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Ubah', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Hapus', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Catat perubahan status', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Tambah status', exact: true })).toHaveCount(0);

  await openNavPage(page, 'Pembayaran', viewportKind);
  await expect(page.getByRole('heading', { name: 'Tandai lunas manual dengan pratinjau bulan' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Catat pembayaran', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Simpan pembayaran', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Batalkan', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Kirim bukti', exact: true })).toHaveCount(0);

  await openNavPage(page, 'Kas', viewportKind);
  await expect(page.getByRole('heading', { name: 'Transaksi kas dua akun' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Catat transaksi', exact: true })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Koreksi saldo', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Simpan transaksi', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Tambah kategori', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Koreksi transaksi', exact: true })).toHaveCount(0);

  await openNavPage(page, 'Tunggakan', viewportKind);
  await expect(page.getByRole('heading', { name: 'Siapa yang perlu diingatkan lebih dulu?' })).toBeVisible();
  await expect(page.getByText(sentinel.headName, { exact: true }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Ingatkan', exact: true })).toHaveCount(0);

  await openNavPage(page, 'Pengaturan', viewportKind);
  await expect(page.getByRole('heading', { name: 'Aturan buku kas RT' })).toBeVisible();
  await expect(page.getByText('Mode baca saja untuk role RT.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Simpan pengaturan', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Tambah akun', exact: true })).toHaveCount(0);
}

for (const viewportKind of ['desktop', 'mobile'] as const) {
  for (const role of ['bendahara', 'rt', 'viewer'] as const) {
    test(`navigasi ${role} di viewport ${viewportKind}`, async ({ browser }) => {
      const { context, page } = await authenticatedRolePage(browser, role, viewportKind);
      try {
        const labels = viewportKind === 'desktop' ? await desktopMenuLabels(page) : await mobileMenuLabels(page);
        expect(labels).toEqual([...expectedMenus[role]].sort());
        if (role === 'rt') {
          await assertRtReadOnlyPages(page, viewportKind);
        }
      } finally {
        await context.close();
      }
    });
  }
}

function formatMonthLabel(month: string): string {
  const [year, monthNumber] = month.split('-').map(Number);
  return new Intl.DateTimeFormat('id-ID', { month: 'long', year: 'numeric' }).format(new Date(year, monthNumber - 1, 1));
}

test('sentinel Viewer tidak bocor di Ringkasan, Laporan, tampilan cetak, dan CSV', async ({ browser }) => {
  const { context, page } = await authenticatedRolePage(browser, 'viewer', 'desktop');
  try {
    const duesApi = await context.request.get(`${baseUrl}/api/summary/dues`);
    const cashApi = await context.request.get(`${baseUrl}/api/summary/cash`);
    expect(duesApi.status(), await duesApi.text()).toBe(200);
    expect(cashApi.status(), await cashApi.text()).toBe(200);
    const duesBody = await duesApi.text();
    const cashBody = await cashApi.text();
    expectForbiddenSentinelsAbsent(duesBody, 'respons summary dues Viewer');
    expectForbiddenSentinelsAbsent(cashBody, 'respons summary cash Viewer');
    expect(cashBody).toContain(sentinel.category);

    await expect(page.getByText(sentinel.category).first()).toBeVisible();
    const summaryDom = await page.locator('body').innerText();
    expectForbiddenSentinelsAbsent(summaryDom, 'DOM Ringkasan Viewer');

    const apiReport = await context.request.get(`${baseUrl}/api/reports/monthly?month=${reportMonth}&place=Kota%20Fiktif`);
    expect(apiReport.status(), await apiReport.text()).toBe(200);
    const apiReportBody = await apiReport.text();
    expectForbiddenSentinelsAbsent(apiReportBody, 'respons JSON laporan Viewer');
    expect(apiReportBody).toContain(sentinel.category);

    await openNavPage(page, 'Laporan', 'desktop');
    await expect(page.locator('#report-month')).toBeVisible();
    await page.locator('#report-month').fill(reportMonth);
    await expect(page.locator('.report-document')).toHaveAttribute('aria-label', `Laporan Kas Bulanan ${formatMonthLabel(reportMonth)}`);
    await expect(page.locator('.report-document').getByText(sentinel.category).first()).toBeVisible();
    const reportDom = await page.locator('.report-document').innerText();
    expectForbiddenSentinelsAbsent(reportDom, 'DOM Laporan Viewer');
    expect(reportDom).toContain(sentinel.category);

    await page.emulateMedia({ media: 'print' });
    await expect(page.locator('.report-document')).toBeVisible();
    await expect(page.locator('.report-controls')).toBeHidden();
    const printDom = await page.locator('.report-document').innerText();
    expectForbiddenSentinelsAbsent(printDom, 'tampilan cetak Viewer');
    expect(printDom).toContain(sentinel.category);
    await page.emulateMedia({ media: 'screen' });

    const csvLink = page.getByRole('link', { name: 'Unduh CSV', exact: true });
    await expect(csvLink).toBeVisible();
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      csvLink.click()
    ]);
    const downloadPath = await download.path();
    expect(downloadPath).not.toBeNull();
    const csv = readFileSync(downloadPath!, 'utf8');
    expectForbiddenSentinelsAbsent(csv, 'CSV laporan Viewer');
    expect(csv).toContain(sentinel.category);
  } finally {
    await context.close();
  }
});

async function browserStorageText(page: Page, context: BrowserContext): Promise<string> {
  const webStorage = await page.evaluate(async () => {
    const serialize = (storage: Storage) => Object.keys(storage).map((key) => `${key}=${storage.getItem(key) ?? ''}`).join('\n');
    const databases = typeof indexedDB.databases === 'function' ? await indexedDB.databases() : [];
    return JSON.stringify({
      localStorage: serialize(localStorage),
      sessionStorage: serialize(sessionStorage),
      indexedDbNames: databases.map((database) => database.name ?? '')
    });
  });
  const cookies = await context.cookies(baseUrl);
  return `${webStorage}\n${JSON.stringify(cookies.map((cookie) => ({ name: cookie.name, value: cookie.value, path: cookie.path })))}`;
}

async function cacheStorageText(page: Page): Promise<string> {
  return page.evaluate(async () => {
    if (!('caches' in window)) {
      return '';
    }
    const parts: string[] = [];
    for (const cacheName of await caches.keys()) {
      parts.push(`cache:${cacheName}`);
      const cache = await caches.open(cacheName);
      for (const request of await cache.keys()) {
        parts.push(request.url);
        const response = await cache.match(request);
        const contentType = response?.headers.get('content-type') ?? '';
        if (response && /(?:text|json|javascript|html|css|svg)/.test(contentType)) {
          parts.push(await response.clone().text());
        }
      }
    }
    return parts.join('\n');
  });
}

for (const sourceRole of ['bendahara', 'rt'] as const) {
  test(`logout ${sourceRole} lalu login Viewer di tab sama tidak meninggalkan data sensitif`, async ({ browser }) => {
    const { context, page } = await authenticatedRolePage(browser, sourceRole, 'desktop');
    try {
      await openNavPage(page, 'Rumah', 'desktop');
      await expect(page.getByText(sentinel.headName, { exact: true }).first()).toBeVisible();
      await expect(page.getByText(sentinel.waPhone, { exact: true }).first()).toBeVisible();
      await openNavPage(page, 'Tunggakan', 'desktop');
      await expect(page.getByRole('heading', { name: 'Siapa yang perlu diingatkan lebih dulu?' })).toBeVisible();
      await expect(page.getByText(sentinel.headName, { exact: true }).first()).toBeVisible();

      const logoutResponse = page.waitForResponse((response) => response.url().includes('/api/auth/logout') && response.request().method() === 'POST');
      await page.getByRole('button', { name: 'Keluar', exact: true }).first().click();
      expect((await logoutResponse).status()).toBe(200);
      await expect(page.getByRole('heading', { name: 'Masuk ke Kas RT-ku', exact: true })).toBeVisible();

      const viewerRequests: string[] = [];
      page.on('request', (request) => viewerRequests.push(request.url()));
      await loginAs(page, 'viewer');
      const duesResponse = page.waitForResponse((response) => response.url().includes('/api/summary/dues'));
      const cashResponse = page.waitForResponse((response) => response.url().includes('/api/summary/cash'));
      await page.reload();
      await Promise.all([duesResponse, cashResponse]);
      await expect(page.getByRole('heading', { name: 'Iuran dan tunggakan' })).toBeVisible();

      const viewerDom = await page.locator('body').innerText();
      expectForbiddenSentinelsAbsent(viewerDom, `DOM setelah ${sourceRole} diganti Viewer`);
      expect(viewerRequests.some((url) => url.includes('/api/households'))).toBe(false);
      expect(viewerRequests.some((url) => url.includes('/api/settings'))).toBe(false);

      const storage = await browserStorageText(page, context);
      expectForbiddenSentinelsAbsent(storage, `state browser setelah ${sourceRole} diganti Viewer`);
      const cacheText = await cacheStorageText(page);
      expectForbiddenSentinelsAbsent(cacheText, `cache service worker setelah ${sourceRole} diganti Viewer`);
    } finally {
      await context.close();
    }
  });
}
