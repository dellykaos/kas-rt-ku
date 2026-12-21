import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { startProductionAppServer, type ProductionAppServer } from './support/app-server.js';

const png1x1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const passphrase = 'passphrase-production-flows-fiktif';

let productionServer: ProductionAppServer | null = null;
let appUrl = '';

test.beforeAll(async () => {
  productionServer = await startProductionAppServer({ passphrase });
  appUrl = productionServer.appUrl;
});

test.afterAll(async () => {
  await productionServer?.close();
});

async function login(context: BrowserContext) {
  const response = await context.request.post(`${appUrl}/api/auth/login`, {
    data: { username: 'bendahara', passphrase }
  });
  expect(response.ok(), await response.text()).toBeTruthy();
}

async function openAuthenticatedApp(page: Page) {
  await page.goto(appUrl);
  await expect(page.locator('.side-nav')).toBeVisible();
}

function navButton(page: Page, name: string) {
  return page.locator('.side-nav').getByRole('button', { name, exact: true });
}

async function openSettings(page: Page) {
  await navButton(page, 'Pengaturan').click();
  await expect(page.getByRole('heading', { name: 'Aturan buku kas RT' })).toBeVisible();
}

async function openCash(page: Page) {
  await navButton(page, 'Kas').click();
  await expect(page.getByRole('heading', { name: 'Transaksi kas dua akun' })).toBeVisible();
}

async function openArrearsAt(page: Page, date: string) {
  await navButton(page, 'Tunggakan').click();
  await expect(page.getByRole('heading', { name: 'Siapa yang perlu diingatkan lebih dulu?' })).toBeVisible();
  const changedResponse = page.waitForResponse((response) => response.url().includes(`/api/reminders?date=${date}`) && response.ok());
  await page.getByRole('textbox', { name: 'Tanggal hitung' }).fill(date);
  await changedResponse;
}

async function openPayments(page: Page) {
  await navButton(page, 'Pembayaran').click();
  await expect(page.getByRole('heading', { name: 'Tandai lunas manual dengan pratinjau bulan' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Entri pembayaran' })).toBeVisible();
}

async function createHousehold(context: BrowserContext, overrides: Record<string, unknown>) {
  const response = await context.request.post(`${appUrl}/api/households`, {
    data: {
      house_number: 91,
      house_letter: '',
      head_name: 'Kepala Fiktif 91',
      wa_phone: '081200000091',
      billing_start_month: '2026-10',
      opening_arrears_months: 0,
      ...overrides
    }
  });
  expect(response.ok(), await response.text()).toBeTruthy();
  return response.json() as Promise<{ id: number }>;
}

async function createPayment(context: BrowserContext, householdId: number) {
  const response = await context.request.post(`${appUrl}/api/payments`, {
    data: {
      household_id: householdId,
      paid_on: '2026-12-01',
      months_count: 1,
      method: 'transfer',
      account_id: 'bca',
      idempotency_key: `production-flow-payment-${householdId}`
    }
  });
  expect(response.ok(), await response.text()).toBeTruthy();
  return response.json() as Promise<{ id: number }>;
}

async function ensureCashOpening(context: BrowserContext) {
  const current = await context.request.get(`${appUrl}/api/cash-opening`);
  expect(current.ok(), await current.text()).toBeTruthy();
  const body = await current.json() as { status: 'unconfigured' | 'confirmed' };
  if (body.status === 'confirmed') {
    return;
  }
  const confirmed = await context.request.post(`${appUrl}/api/cash-opening/confirm`, {
    data: { month: '2026-01', balances: { bca: 1_000_000_000, cash: 10_000_000 } }
  });
  expect(confirmed.ok(), await confirmed.text()).toBeTruthy();
}

async function interceptWaMe(context: BrowserContext, urls: string[]) {
  await context.route('https://wa.me/**', async (route) => {
    urls.push(route.request().url());
    await route.fulfill({
      status: 200,
      contentType: 'text/html',
      body: '<html><body>WA fiktif untuk tes production</body></html>'
    });
  });
}

async function expectBlobImageReady(locator: ReturnType<Page['getByRole']>) {
  await expect(locator).toBeVisible();
  await expect(locator).toHaveAttribute('src', /^blob:/);
  await expect(locator).toHaveJSProperty('naturalWidth', 1);
}

test('PWA offline memuat shell dari service worker dan kontrol tanpa service worker gagal', async ({ page, context, browser }) => {
  await page.goto(appUrl);
  await expect(page.getByRole('heading', { name: 'Masuk ke Kas RT-ku' })).toBeVisible();
  await page.waitForFunction(async () => {
    if (!('serviceWorker' in navigator)) {
      return false;
    }
    const registration = await navigator.serviceWorker.ready;
    return registration.active?.state === 'activated';
  });

  await page.reload();
  await expect(page.getByRole('heading', { name: 'Masuk ke Kas RT-ku' })).toBeVisible();
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);

  await context.setOffline(true);
  const offlineResponse = await page.reload();
  expect(offlineResponse, 'respons navigasi reload offline').not.toBeNull();
  expect(offlineResponse!.fromServiceWorker(), 'respons offline harus dilayani service worker').toBe(true);
  await expect(page.getByRole('heading', { name: 'Masuk ke Kas RT-ku' })).toBeVisible();

  const controlContext = await browser.newContext({ serviceWorkers: 'block' });
  try {
    const controlPage = await controlContext.newPage();
    await controlPage.goto(appUrl);
    await expect(controlPage.getByRole('heading', { name: 'Masuk ke Kas RT-ku' })).toBeVisible();
    const cdp = await controlContext.newCDPSession(controlPage);
    await cdp.send('Network.enable');
    await cdp.send('Network.clearBrowserCache');
    await controlContext.setOffline(true);
    await expect(controlPage.reload()).rejects.toThrow('ERR_INTERNET_DISCONNECTED');
  } finally {
    await controlContext.close();
  }
});

test('preview blob logo kop tampil sebelum simpan dan logo tersimpan tampil lagi sebagai blob setelah reload', async ({ page, context }) => {
  await login(context);
  await openAuthenticatedApp(page);
  await openSettings(page);

  await page.getByLabel('Pilih logo kiri').setInputFiles({ name: 'logo-kiri-fiktif.png', mimeType: 'image/png', buffer: png1x1 });
  await expectBlobImageReady(page.getByRole('img', { name: 'Logo kiri' }));

  await page.getByRole('button', { name: 'Simpan pengaturan', exact: true }).click();
  await expect(page.getByText('Pengaturan tersimpan.')).toBeVisible();

  await page.reload();
  await openSettings(page);
  await expectBlobImageReady(page.getByRole('img', { name: 'Logo kiri' }));
});

test('preview blob foto nota tampil dan transaksi tersimpan tanpa kegagalan unggah nota', async ({ page, context }) => {
  await login(context);
  await ensureCashOpening(context);
  await openAuthenticatedApp(page);
  await openCash(page);

  await page.locator('#cash_account').selectOption('bca');
  await page.locator('#cash_category').selectOption({ label: 'Token listrik' });
  await page.locator('#cash_amount').fill('10.000');
  await page.locator('#cash_description').fill('Pengeluaran fiktif production');
  await page.locator('#cash_receipt').setInputFiles({ name: 'nota-fiktif.png', mimeType: 'image/png', buffer: png1x1 });

  await expectBlobImageReady(page.getByRole('img', { name: 'Pratinjau foto nota' }));
  await page.getByRole('button', { name: 'Simpan transaksi', exact: true }).click();
  await expect(page.locator('.form-success')).toContainText(/Transaksi #\d+ tersimpan\./);
  await expect(page.getByText(/Foto nota tidak dapat diunggah\.|masih belum dapat diunggah\./)).toHaveCount(0);
});

test('popup WhatsApp pengingat dan bukti pembayaran terbuka tepat satu kali di build production', async ({ page, context }) => {
  await login(context);
  await createHousehold(context, {
    house_number: 91,
    head_name: 'Kepala Fiktif 91',
    wa_phone: '081200000091'
  });
  const paymentHousehold = await createHousehold(context, {
    house_number: 92,
    head_name: 'Kepala Fiktif 92',
    wa_phone: '081200000092'
  });
  await createPayment(context, paymentHousehold.id);

  const waUrls: string[] = [];
  await interceptWaMe(context, waUrls);
  const popupPages: Page[] = [];
  page.on('popup', (popup) => popupPages.push(popup));

  await openAuthenticatedApp(page);
  await openArrearsAt(page, '2026-12-01');
  const reminderRow = page.locator('tbody', { hasText: 'Kepala Fiktif 91' });
  await expect(reminderRow.getByRole('button', { name: 'Ingatkan' })).toBeEnabled();
  await reminderRow.getByRole('button', { name: 'Ingatkan' }).click();

  await expect.poll(() => popupPages.length).toBe(1);
  const reminderPopup = popupPages[0];
  expect(reminderPopup, 'popup pengingat WA').toBeTruthy();
  await reminderPopup.waitForURL('https://wa.me/**');
  expect(reminderPopup.url()).toContain('https://wa.me/6281200000091?text=');
  expect(new URL(reminderPopup.url()).searchParams.get('text')?.length).toBeGreaterThan(0);
  await reminderPopup.close();
  expect(popupPages).toHaveLength(1);
  expect(waUrls.filter((url) => url.startsWith('https://wa.me/6281200000091?text='))).toHaveLength(1);
  await expect(page.getByRole('heading', { name: 'Siapa yang perlu diingatkan lebih dulu?' })).toBeVisible();

  await openPayments(page);
  const receiptCard = page.locator('.payment-card', { hasText: 'Kepala Fiktif 92' }).first();
  await expect(receiptCard.getByRole('button', { name: 'Kirim bukti' })).toBeEnabled();
  await receiptCard.getByRole('button', { name: 'Kirim bukti' }).click();

  await expect.poll(() => popupPages.length).toBe(2);
  const receiptPopup = popupPages[1];
  await receiptPopup.waitForURL('https://wa.me/**');
  expect(receiptPopup.url()).toContain('https://wa.me/6281200000092?text=');
  expect(new URL(receiptPopup.url()).searchParams.get('text')?.length).toBeGreaterThan(0);
  await receiptPopup.close();
  expect(popupPages).toHaveLength(2);
  expect(waUrls.filter((url) => url.startsWith('https://wa.me/6281200000092?text='))).toHaveLength(1);
  await expect(page.getByRole('heading', { name: 'Tandai lunas manual dengan pratinjau bulan' })).toBeVisible();
});
