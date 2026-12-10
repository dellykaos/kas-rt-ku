import { expect, test, type BrowserContext, type Page } from '@playwright/test';

const baseUrl = 'http://127.0.0.1:4177';

type WindowWithReceiptOpenFeatures = Window & {
  __receiptOpenFeaturesForTest?: Array<string | undefined>;
};

async function authenticate(page: Page) {
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Keluar', exact: true })).toBeVisible();
}

async function openPayments(page: Page) {
  const paymentsResponse = page.waitForResponse((response) => response.url().endsWith('/api/payments') && response.ok());
  await page.getByRole('button', { name: 'Pembayaran', exact: true }).click();
  await paymentsResponse;
  await expect(page.getByRole('heading', { name: 'Entri pembayaran' })).toBeVisible();
}

async function createHousehold(context: BrowserContext, overrides: Record<string, unknown>) {
  const response = await context.request.post(`${baseUrl}/api/households`, {
    data: {
      house_number: 31,
      house_letter: '',
      head_name: 'Kepala Fiktif 31',
      wa_phone: '081200000031',
      billing_start_month: '2026-10',
      opening_arrears_months: 0,
      ...overrides
    }
  });
  expect(response.ok(), await response.text()).toBeTruthy();
  return response.json() as Promise<{ id: number }>;
}

async function createPayment(context: BrowserContext, householdId: number, monthsCount = 2) {
  const response = await context.request.post(`${baseUrl}/api/payments`, {
    data: {
      household_id: householdId,
      paid_on: '2026-12-01',
      months_count: monthsCount,
      method: 'transfer',
      account_id: 'bca'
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

async function forceNullReceiptPopupHandles(page: Page) {
  await page.addInitScript(() => {
    const originalOpen = window.open.bind(window);
    const openWindow = window as WindowWithReceiptOpenFeatures;
    openWindow.__receiptOpenFeaturesForTest = [];
    window.open = ((url?: string | URL, target?: string, features?: string) => {
      if (url === '' && target === '_blank') {
        return null;
      }
      if (typeof url === 'string' && url.startsWith('https://wa.me/')) {
        openWindow.__receiptOpenFeaturesForTest?.push(features);
        originalOpen(url, target, features);
        return null;
      }
      return originalOpen(url, target, features);
    }) as typeof window.open;
  });
}

test('mobile + keyboard: Kirim bukti mencatat kind bukti, membuka wa.me, dan tidak mengubah last_reminded_at', async ({ page, context }) => {
  await authenticate(page);
  const household = await createHousehold(context, {
    house_number: 31,
    head_name: 'Kepala Fiktif 31',
    wa_phone: '0812-3456 7890'
  });
  const noWaHousehold = await createHousehold(context, {
    house_number: 32,
    head_name: 'Kepala Fiktif 32',
    wa_phone: null
  });
  const reversedHousehold = await createHousehold(context, {
    house_number: 34,
    head_name: 'Kepala Fiktif 34',
    wa_phone: '081200000034'
  });

  const seededReminder = await context.request.post(`${baseUrl}/api/households/${household.id}/reminders`, {
    data: { kind: 'reminder', message: 'Pengingat fiktif sebelumnya' }
  });
  expect(seededReminder.ok()).toBeTruthy();
  const seededReminderBody = await seededReminder.json() as { created_at: string };

  await createPayment(context, household.id);
  await createPayment(context, noWaHousehold.id);
  const reversedPayment = await createPayment(context, reversedHousehold.id, 1);
  const reversal = await context.request.post(`${baseUrl}/api/payments/${reversedPayment.id}/reversal`);
  expect(reversal.ok()).toBeTruthy();

  const interactionEvents: string[] = [];
  let postedBody: { kind?: string; message?: string } = {};
  await context.route('**/api/households/*/reminders', async (route) => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON() as { kind?: string; message?: string };
      if (body.kind === 'bukti') {
        interactionEvents.push('log');
        postedBody = body;
      }
    }
    await route.continue();
  });
  await interceptWaMe(context, interactionEvents);
  await openPayments(page);

  const receiptCard = page.locator('.payment-card', { hasText: 'Kepala Fiktif 31' }).first();
  const receiptButton = receiptCard.getByRole('button', { name: 'Kirim bukti' });
  await expect(receiptButton).toBeVisible();
  await expect(receiptButton).toBeEnabled();
  await receiptButton.focus();
  await expect(receiptButton).toBeFocused();

  const popupPromise = page.waitForEvent('popup');
  const logResponsePromise = page.waitForResponse((response) => response.url().includes(`/api/households/${household.id}/reminders`) && response.status() === 201);
  await page.keyboard.press('Enter');

  const [popup, logResponse] = await Promise.all([popupPromise, logResponsePromise]);
  expect(logResponse.ok()).toBeTruthy();
  await popup.waitForURL('https://wa.me/**');
  expect(postedBody.kind).toBe('bukti');
  expect(popup.url()).toContain('https://wa.me/6281234567890?text=');
  const waEventIndex = interactionEvents.findIndex((event) => event.startsWith('wa:https://wa.me/'));
  expect(waEventIndex).toBeGreaterThan(-1);
  expect(interactionEvents.indexOf('log')).toBeGreaterThan(-1);
  expect(interactionEvents.indexOf('log')).toBeLessThan(waEventIndex);
  const waUrl = new URL(interactionEvents[waEventIndex].slice(3));
  const waMessage = waUrl.searchParams.get('text') ?? '';
  expect(waMessage).toBe(postedBody.message);
  expect(waMessage).toContain('Kepala Fiktif 31');
  expect(waMessage).toContain('Oktober 2026, Desember 2026');
  expect(waMessage).toContain('Rp400.000');
  expect(waMessage).not.toContain('rekening');
  await popup.close();

  const noWaCard = page.locator('.payment-card', { hasText: 'Kepala Fiktif 32' }).first();
  await expect(noWaCard).toBeVisible();
  await expect(noWaCard.getByRole('button', { name: 'Kirim bukti' })).toHaveCount(0);
  const reversedCards = page.locator('.payment-card', { hasText: 'Kepala Fiktif 34' });
  await expect(reversedCards).toHaveCount(2);
  await expect(reversedCards.getByRole('button', { name: 'Kirim bukti' })).toHaveCount(0);

  const remindersResponse = await context.request.get(`${baseUrl}/api/reminders?date=2026-12-01`);
  expect(remindersResponse.ok()).toBeTruthy();
  const reminders = await remindersResponse.json() as {
    households: Array<{ household_id: number; last_reminded_at: string | null }>;
  };
  const reminderRow = reminders.households.find((row) => row.household_id === household.id);
  expect(reminderRow?.last_reminded_at).toBe(seededReminderBody.created_at);

  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test('fallback null tetap membuka popup wa.me nyata, menampilkan catatan tidak pasti, dan tautan manual bisa dipakai dengan Enter', async ({ page, context }) => {
  await forceNullReceiptPopupHandles(page);
  await authenticate(page);
  const household = await createHousehold(context, {
    house_number: 36,
    head_name: 'Kepala Fiktif 36',
    wa_phone: '081200000036'
  });
  await createPayment(context, household.id);

  const interactionEvents: string[] = [];
  let buktiLogCount = 0;
  await context.route('**/api/households/*/reminders', async (route) => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON() as { kind?: string };
      if (body.kind === 'bukti') {
        buktiLogCount += 1;
        interactionEvents.push('log');
      }
    }
    await route.continue();
  });
  await interceptWaMe(context, interactionEvents);
  await openPayments(page);

  const card = page.locator('.payment-card', { hasText: 'Kepala Fiktif 36' }).first();
  const popupPromise = page.waitForEvent('popup');
  await card.getByRole('button', { name: 'Kirim bukti' }).click();

  const popup = await popupPromise;
  await popup.waitForURL('https://wa.me/**');
  const waEventIndex = interactionEvents.findIndex((event) => event.startsWith('wa:https://wa.me/'));
  expect(waEventIndex).toBeGreaterThan(-1);
  expect(interactionEvents.indexOf('log')).toBeGreaterThan(-1);
  expect(interactionEvents.indexOf('log')).toBeLessThan(waEventIndex);

  await expect(card.getByText('WhatsApp mungkin sudah terbuka di tab baru. Jika tab baru tidak muncul, gunakan tautan Buka WA manual.')).toBeVisible();
  await expect(card.getByText('WhatsApp tidak terbuka di tab baru.')).toHaveCount(0);
  const manualLink = card.getByRole('link', { name: 'Buka WA manual' });
  await expect(manualLink).toBeVisible();
  await expect(manualLink).toHaveAttribute('rel', 'noopener noreferrer');
  const openFeatures = await page.evaluate(() => (window as WindowWithReceiptOpenFeatures).__receiptOpenFeaturesForTest ?? []);
  expect(openFeatures).toContain('noopener');
  const waUrl = new URL(interactionEvents[waEventIndex].slice(3));
  const manualUrl = new URL(await manualLink.getAttribute('href') ?? '');
  expect(`${manualUrl.origin}${manualUrl.pathname}`).toBe(`${waUrl.origin}${waUrl.pathname}`);
  expect(manualUrl.searchParams.get('text')).toBe(waUrl.searchParams.get('text'));
  await popup.close();

  const manualPopupPromise = page.waitForEvent('popup');
  await manualLink.focus();
  await expect(manualLink).toBeFocused();
  await page.keyboard.press('Enter');
  const manualPopup = await manualPopupPromise;
  await manualPopup.waitForURL('https://wa.me/**');
  await manualPopup.close();
  expect(buktiLogCount).toBe(1);
});

test('fallback null dengan log 500 tidak menampilkan klaim WhatsApp tetap dibuka', async ({ page, context }) => {
  await forceNullReceiptPopupHandles(page);
  await authenticate(page);
  const household = await createHousehold(context, {
    house_number: 37,
    head_name: 'Kepala Fiktif 37',
    wa_phone: '081200000037'
  });
  await createPayment(context, household.id);

  const interactionEvents: string[] = [];
  await context.route('**/api/households/*/reminders', async (route) => {
    if (route.request().method() === 'POST') {
      interactionEvents.push('log-failed');
    }
    await route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'Kegagalan log fiktif' })
    });
  });
  await interceptWaMe(context, interactionEvents);
  await openPayments(page);

  const card = page.locator('.payment-card', { hasText: 'Kepala Fiktif 37' }).first();
  const popupPromise = page.waitForEvent('popup');
  await card.getByRole('button', { name: 'Kirim bukti' }).click();

  const popup = await popupPromise;
  await popup.waitForURL('https://wa.me/**');
  expect(interactionEvents.indexOf('log-failed')).toBeGreaterThan(-1);
  expect(interactionEvents.findIndex((event) => event.startsWith('wa:https://wa.me/'))).toBeGreaterThan(interactionEvents.indexOf('log-failed'));
  await popup.close();

  await expect(card.getByText('Catatan bukti bayar gagal disimpan. WhatsApp mungkin sudah terbuka di tab baru. Jika tab baru tidak muncul, gunakan tautan Buka WA manual.', { exact: true })).toBeVisible();
  await expect(card.getByText('tetap dibuka')).toHaveCount(0);
  await expect(card.getByRole('link', { name: 'Buka WA manual' })).toBeVisible();
});

test('tab reservasi tertutup dengan log 500 tidak menampilkan klaim WhatsApp tetap dibuka', async ({ page, context }) => {
  await authenticate(page);
  const household = await createHousehold(context, {
    house_number: 38,
    head_name: 'Kepala Fiktif 38',
    wa_phone: '081200000038'
  });
  await createPayment(context, household.id);

  let resolveLogRequested: () => void = () => {};
  const logRequested = new Promise<void>((resolve) => {
    resolveLogRequested = resolve;
  });
  let releaseLog: () => void = () => {};
  const holdLog = new Promise<void>((resolve) => {
    releaseLog = resolve;
  });
  const interactionEvents: string[] = [];
  await context.route('**/api/households/*/reminders', async (route) => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON() as { kind?: string };
      if (body.kind === 'bukti') {
        resolveLogRequested();
        await holdLog;
      }
    }
    await route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'Kegagalan log fiktif' })
    });
  });
  await interceptWaMe(context, interactionEvents);
  await openPayments(page);

  const card = page.locator('.payment-card', { hasText: 'Kepala Fiktif 38' }).first();
  const popupPromise = page.waitForEvent('popup');
  await card.getByRole('button', { name: 'Kirim bukti' }).click();
  const popup = await popupPromise;
  await logRequested;
  await popup.close();
  releaseLog();

  await expect(card.getByText('Catatan bukti bayar gagal disimpan. WhatsApp tidak terbuka di tab baru. Gunakan tautan Buka WA manual.', { exact: true })).toBeVisible();
  await expect(card.getByText('tetap dibuka')).toHaveCount(0);
  await expect(card.getByRole('link', { name: 'Buka WA manual' })).toBeVisible();
  expect(interactionEvents.filter((event) => event.startsWith('wa:https://wa.me/'))).toHaveLength(0);
});

test('WA tetap terbuka dan catatan tampil saat logging bukti gagal', async ({ page, context }) => {
  await authenticate(page);
  const household = await createHousehold(context, {
    house_number: 33,
    head_name: 'Kepala Fiktif 33',
    wa_phone: '081200000033'
  });
  await createPayment(context, household.id);

  const interactionEvents: string[] = [];
  await context.route('**/api/households/*/reminders', async (route) => {
    if (route.request().method() === 'POST') {
      interactionEvents.push('log-failed');
    }
    await route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'Kegagalan log fiktif' })
    });
  });
  await interceptWaMe(context, interactionEvents);
  await openPayments(page);

  const card = page.locator('.payment-card', { hasText: 'Kepala Fiktif 33' }).first();
  const popupPromise = page.waitForEvent('popup');
  await card.getByRole('button', { name: 'Kirim bukti' }).click();

  const popup = await popupPromise;
  await popup.waitForURL('https://wa.me/**');
  expect(interactionEvents.indexOf('log-failed')).toBeGreaterThan(-1);
  expect(interactionEvents.findIndex((event) => event.startsWith('wa:https://wa.me/'))).toBeGreaterThan(interactionEvents.indexOf('log-failed'));
  await popup.close();

  await expect(card.getByText('Catatan bukti bayar gagal disimpan, tetapi WhatsApp tetap dibuka.')).toBeVisible();
});

test('tab reservasi yang ditutup sebelum log selesai menampilkan tautan WA manual', async ({ page, context }) => {
  await authenticate(page);
  const household = await createHousehold(context, {
    house_number: 35,
    head_name: 'Kepala Fiktif 35',
    wa_phone: '081200000035'
  });
  await createPayment(context, household.id);

  let resolveLogRequested: () => void = () => {};
  const logRequested = new Promise<void>((resolve) => {
    resolveLogRequested = resolve;
  });
  let releaseLog: () => void = () => {};
  const holdLog = new Promise<void>((resolve) => {
    releaseLog = resolve;
  });
  const interactionEvents: string[] = [];
  await context.route('**/api/households/*/reminders', async (route) => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON() as { kind?: string };
      if (body.kind === 'bukti') {
        resolveLogRequested();
        await holdLog;
      }
    }
    await route.continue();
  });
  await interceptWaMe(context, interactionEvents);
  await openPayments(page);

  const card = page.locator('.payment-card', { hasText: 'Kepala Fiktif 35' }).first();
  const popupPromise = page.waitForEvent('popup');
  await card.getByRole('button', { name: 'Kirim bukti' }).click();
  const popup = await popupPromise;
  await logRequested;
  await popup.close();
  releaseLog();

  await expect(card.getByText('WhatsApp tidak terbuka di tab baru. Gunakan tautan Buka WA manual.')).toBeVisible();
  await expect(card.getByRole('link', { name: 'Buka WA manual' })).toBeVisible();
  expect(interactionEvents.filter((event) => event.startsWith('wa:https://wa.me/'))).toHaveLength(0);
});
