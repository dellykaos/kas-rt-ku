import { expect, test, type BrowserContext, type Page } from '@playwright/test';

const baseUrl = 'http://127.0.0.1:4177';
const passphrase = 'passphrase-e2e-fiktif';

type WindowWithOpenFeatures = Window & {
  __openFeaturesForTest?: Array<string | undefined>;
};

async function authenticate(page: Page) {
  await page.goto('/');
  const passphraseField = page.getByRole('textbox', { name: 'Passphrase' });
  await expect(passphraseField).toBeVisible();
  await passphraseField.fill(passphrase);
  await page.locator('form button[type="submit"]').click();
  await expect(page.getByRole('button', { name: 'Keluar' })).toBeVisible();
}

async function openArrearsAt(page: Page, date: string) {
  const initialResponse = page.waitForResponse((response) => response.url().includes('/api/reminders?date=') && response.ok());
  await page.getByRole('button', { name: 'Tunggakan' }).click();
  await initialResponse;

  const changedResponse = page.waitForResponse((response) => response.url().includes(`/api/reminders?date=${date}`) && response.ok());
  await page.getByRole('textbox', { name: 'Tanggal hitung' }).fill(date);
  await changedResponse;
}

async function createHousehold(context: BrowserContext, overrides: Record<string, unknown>) {
  const response = await context.request.post(`${baseUrl}/api/households`, {
    data: {
      house_number: 6,
      house_letter: 'A',
      head_name: 'Kepala Fiktif 6A',
      wa_phone: '081200000006',
      billing_start_month: '2026-10',
      opening_arrears_months: 0,
      ...overrides
    }
  });
  expect(response.ok(), await response.text()).toBeTruthy();
  return response.json() as Promise<{ id: number }>;
}

async function interceptWaMe(context: BrowserContext, events: string[]) {
  await context.route('https://wa.me/**', async (route) => {
    events.push(`wa:${route.request().url()}`);
    await route.fulfill({
      status: 200,
      contentType: 'text/html',
      body: '<html><body>WA fiktif untuk tes</body></html>'
    });
  });
}

test('mobile + keyboard: tombol Ingatkan membuka wa.me hasil render, menampilkan daftar berjalan, dan menandai rumah tanpa WA', async ({ page, context }) => {
  await authenticate(page);
  await createHousehold(context, {
    house_number: 6,
    house_letter: 'A',
    head_name: 'Kepala Fiktif 6A',
    wa_phone: '0812-3456 7890',
    billing_start_month: '2026-10'
  });
  await createHousehold(context, {
    house_number: 7,
    house_letter: '',
    head_name: 'Kepala Fiktif 7',
    wa_phone: null,
    billing_start_month: '2026-10'
  });
  await createHousehold(context, {
    house_number: 12,
    house_letter: '',
    head_name: 'Kepala Fiktif 12',
    wa_phone: '081200000012',
    billing_start_month: '2026-12'
  });

  const interactionEvents: string[] = [];
  let postedMessage = '';
  await context.route('**/api/households/*/reminders', async (route) => {
    if (route.request().method() === 'POST') {
      interactionEvents.push('log');
      postedMessage = (route.request().postDataJSON() as { message?: string }).message ?? '';
    }
    await route.continue();
  });
  await interceptWaMe(context, interactionEvents);
  await openArrearsAt(page, '2026-12-01');

  await expect(page.getByRole('columnheader', { name: 'Aksi' })).toBeAttached();
  const firstReminder = page.locator('tbody', { hasText: 'Kepala Fiktif 6A' }).getByRole('button', { name: 'Ingatkan' });
  await expect(firstReminder).toBeEnabled();
  await firstReminder.focus();
  await expect(firstReminder).toBeFocused();

  const popupPromise = page.waitForEvent('popup');
  const logResponsePromise = page.waitForResponse((response) => response.url().includes('/api/households/') && response.url().endsWith('/reminders') && response.status() === 201);
  await page.keyboard.press('Enter');

  const [popup, logResponse] = await Promise.all([popupPromise, logResponsePromise]);
  expect(logResponse.ok()).toBeTruthy();
  await popup.waitForURL('https://wa.me/**');
  expect(popup.url()).toContain('https://wa.me/6281234567890?text=');
  const waEventIndex = interactionEvents.findIndex((event) => event.startsWith('wa:https://wa.me/'));
  expect(waEventIndex).toBeGreaterThan(-1);
  expect(interactionEvents.indexOf('log')).toBeGreaterThan(-1);
  expect(interactionEvents.indexOf('log')).toBeLessThan(waEventIndex);
  const waUrl = new URL(interactionEvents[waEventIndex].slice(3));
  expect(waUrl.searchParams.get('text')).toBe(postedMessage);
  expect(waUrl.searchParams.get('text')).toContain('Kepala Fiktif 6A');
  expect(waUrl.searchParams.get('text')).toContain('Tunggakan:');
  expect(waUrl.searchParams.get('text')).toContain('Rp600.061');
  await popup.close();

  await expect(page.locator('tbody', { hasText: 'Kepala Fiktif 6A' }).getByText(/Terakhir diingatkan /)).toBeVisible();
  const noWaRow = page.locator('tbody', { hasText: 'Kepala Fiktif 7' });
  await expect(noWaRow.getByRole('button', { name: 'Ingatkan' })).toBeDisabled();
  await expect(noWaRow.getByText('Tanpa WA')).toBeVisible();

  await expect(page.getByRole('heading', { name: 'Tagihan berjalan belum lunas' })).toBeVisible();
  const runningCard = page.locator('.running-due-card', { hasText: 'Kepala Fiktif 12' });
  await expect(runningCard).toContainText('Des 2026');
  await expect(runningCard.getByRole('button', { name: 'Ingatkan' })).toBeEnabled();

  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);

  await page.getByRole('button', { name: 'Pengaturan' }).click();
  await expect(page.getByText(/Placeholder tersedia:/)).toBeVisible();
  await expect(page.locator('code', { hasText: '{nominal_transfer}' })).toBeVisible();
  await expect(page.locator('code', { hasText: '{batas_transfer}' }).first()).toBeVisible();
  await expect(page.locator('p.field-help').filter({ hasText: 'paling lambat [tanggal jatuh tempo]' })).toBeVisible();
  await expect(page.locator('p.field-help').filter({ hasText: 'selalu berisi tanggal jatuh tempo siklus' })).toBeVisible();
});

test('peringatan kurang dari 7 hari tampil dulu dan WA tetap terbuka saat log gagal', async ({ page, context }) => {
  await authenticate(page);
  const household = await createHousehold(context, {
    house_number: 21,
    house_letter: 'A',
    head_name: 'Kepala Fiktif 21A',
    wa_phone: '081200000021',
    billing_start_month: '2026-10'
  });
  const seedLog = await context.request.post(`${baseUrl}/api/households/${household.id}/reminders`, {
    data: { kind: 'reminder', message: 'Log fiktif sebelumnya' }
  });
  expect(seedLog.ok()).toBeTruthy();

  await context.route('**/api/households/*/reminders', async (route) => {
    await route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'Kegagalan log fiktif' })
    });
  });
  const eventOrder: string[] = [];
  await interceptWaMe(context, eventOrder);
  await openArrearsAt(page, '2026-12-01');

  const row = page.locator('tbody', { hasText: 'Kepala Fiktif 21A' });
  await expect(row.getByText(/Sudah diingatkan \d+ hari lalu/)).toBeVisible();

  page.once('dialog', (dialog) => {
    eventOrder.push(`dialog:${dialog.message()}`);
    void dialog.accept();
  });
  const popupPromise = page.waitForEvent('popup');
  await row.getByRole('button', { name: 'Ingatkan' }).click();

  const popup = await popupPromise;
  await popup.waitForURL('https://wa.me/**');
  expect(eventOrder[0]).toContain('sudah diingatkan');
  expect(eventOrder[0]).toContain('Buka WhatsApp lagi?');
  expect(eventOrder.filter((event) => event.startsWith('wa:https://wa.me/'))).toHaveLength(1);
  expect(eventOrder.findIndex((event) => event.startsWith('dialog:'))).toBeLessThan(eventOrder.findIndex((event) => event.startsWith('wa:https://wa.me/')));
  await popup.close();

  await expect(row.getByText('Catatan terakhir diingatkan gagal disimpan, tetapi WhatsApp tetap dibuka.')).toBeVisible();
});

test('fallback noopener yang mengembalikan null saat popup terbuka memakai catatan tidak pasti', async ({ page, context }) => {
  await page.addInitScript(() => {
    const originalOpen = window.open.bind(window);
    const openWindow = window as WindowWithOpenFeatures;
    openWindow.__openFeaturesForTest = [];
    window.open = ((url?: string | URL, target?: string, features?: string) => {
      openWindow.__openFeaturesForTest?.push(features);
      if (url === '') {
        return null;
      }
      return originalOpen(url, target, features);
    }) as typeof window.open;
  });
  await authenticate(page);
  await createHousehold(context, {
    house_number: 41,
    house_letter: '',
    head_name: 'Kepala Fiktif 41',
    wa_phone: '081200000041',
    billing_start_month: '2026-10'
  });
  const interactionEvents: string[] = [];
  await interceptWaMe(context, interactionEvents);
  await openArrearsAt(page, '2026-12-01');

  const row = page.locator('tbody', { hasText: 'Kepala Fiktif 41' });
  const popupPromise = page.waitForEvent('popup');
  await row.getByRole('button', { name: 'Ingatkan' }).click();
  const popup = await popupPromise;
  await popup.waitForURL('https://wa.me/**');
  const openFeatures = await page.evaluate(() => (window as WindowWithOpenFeatures).__openFeaturesForTest ?? []);
  expect(openFeatures).toContain('noopener');

  await expect(row.getByText('WhatsApp mungkin sudah terbuka di tab baru. Jika tab baru tidak muncul, gunakan tautan Buka WA manual.')).toBeVisible();
  await expect(row.getByText(/Popup WhatsApp diblokir browser/)).toHaveCount(0);
  await expect(row.getByRole('link', { name: 'Buka WA manual' })).toBeVisible();
  expect(interactionEvents.filter((event) => event.startsWith('wa:https://wa.me/'))).toHaveLength(1);
  await popup.close();
});

test('fallback null tanpa popup menyediakan tautan Buka WA yang dapat dipakai lewat keyboard', async ({ page, context }) => {
  await page.addInitScript(() => {
    window.open = (() => null) as typeof window.open;
  });
  await authenticate(page);
  await createHousehold(context, {
    house_number: 42,
    house_letter: '',
    head_name: 'Kepala Fiktif 42',
    wa_phone: '081200000042',
    billing_start_month: '2026-10'
  });
  const interactionEvents: string[] = [];
  await context.route('**/api/households/*/reminders', async (route) => {
    if (route.request().method() === 'POST') {
      interactionEvents.push('log');
    }
    await route.continue();
  });
  await interceptWaMe(context, interactionEvents);
  await openArrearsAt(page, '2026-12-01');

  const row = page.locator('tbody', { hasText: 'Kepala Fiktif 42' });
  const logResponsePromise = page.waitForResponse((response) => response.url().includes('/api/households/') && response.url().endsWith('/reminders') && response.status() === 201);
  await row.getByRole('button', { name: 'Ingatkan' }).click();
  await logResponsePromise;

  await expect(row.getByText('WhatsApp mungkin sudah terbuka di tab baru. Jika tab baru tidak muncul, gunakan tautan Buka WA manual.')).toBeVisible();
  await expect(row.getByText(/Popup WhatsApp diblokir browser/)).toHaveCount(0);
  expect(interactionEvents.indexOf('log')).toBeGreaterThan(-1);
  expect(interactionEvents.filter((event) => event.startsWith('wa:https://wa.me/'))).toHaveLength(0);

  const manualLink = row.getByRole('link', { name: 'Buka WA manual' });
  await expect(manualLink).toBeVisible();
  await expect(manualLink).toHaveAttribute('href', /https:\/\/wa\.me\/6281200000042\?text=/);
  await expect(manualLink).toHaveAttribute('rel', 'noopener noreferrer');
  await manualLink.focus();
  await expect(manualLink).toBeFocused();
  const manualPopupPromise = page.waitForEvent('popup');
  await page.keyboard.press('Enter');
  const manualPopup = await manualPopupPromise;
  await manualPopup.waitForURL('https://wa.me/**');
  expect(interactionEvents.filter((event) => event.startsWith('wa:https://wa.me/'))).toHaveLength(1);
  await manualPopup.close();
});

test('fallback null dengan log gagal tidak mengklaim WhatsApp pasti terbuka', async ({ page, context }) => {
  await page.addInitScript(() => {
    window.open = (() => null) as typeof window.open;
  });
  await authenticate(page);
  await createHousehold(context, {
    house_number: 43,
    house_letter: '',
    head_name: 'Kepala Fiktif 43',
    wa_phone: '081200000043',
    billing_start_month: '2026-10'
  });
  await context.route('**/api/households/*/reminders', async (route) => {
    await route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'Kegagalan log fiktif' })
    });
  });
  await openArrearsAt(page, '2026-12-01');

  const row = page.locator('tbody', { hasText: 'Kepala Fiktif 43' });
  await row.getByRole('button', { name: 'Ingatkan' }).click();

  await expect(row.getByText('Catatan terakhir diingatkan gagal disimpan. WhatsApp mungkin sudah terbuka di tab baru. Jika tab baru tidak muncul, gunakan tautan Buka WA manual.')).toBeVisible();
  await expect(row.getByText(/tetapi WhatsApp tetap dibuka/)).toHaveCount(0);
  await expect(row.getByRole('link', { name: 'Buka WA manual' })).toBeVisible();
});

test('banner impor muncul saat belum ada impor dan hilang setelah impor baru', async ({ page, context }) => {
  await authenticate(page);
  await openArrearsAt(page, '2026-12-01');

  const banner = page.locator('.import-reminder-banner');
  await expect(banner).toBeVisible();
  await expect(banner).toContainText('Pengingat impor mutasi');
  await expect(banner).toContainText('Belum pernah ada impor mutasi');

  const importResponse = await context.request.post(`${baseUrl}/api/bank-imports`, {
    data: { rows: [], pending_count: 0, discarded_count: 0 }
  });
  expect(importResponse.ok(), await importResponse.text()).toBeTruthy();

  await page.reload();
  await openArrearsAt(page, '2026-12-01');
  await expect(page.locator('.import-reminder-banner')).toHaveCount(0);
});
