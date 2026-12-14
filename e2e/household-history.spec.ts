import { expect, test, type BrowserContext, type Page } from '@playwright/test';

const baseUrl = 'http://127.0.0.1:4177';

async function authenticate(page: Page) {
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Keluar' })).toBeVisible();
}

async function createHousehold(context: BrowserContext, houseNumber: number) {
  const response = await context.request.post(`${baseUrl}/api/households`, {
    data: {
      house_number: houseNumber,
      house_letter: '',
      head_name: `Kepala Fiktif ${houseNumber}`,
      wa_phone: null,
      billing_start_month: '2026-12',
      opening_arrears_months: 2
    }
  });
  expect(response.ok(), await response.text()).toBeTruthy();
  return response.json() as Promise<{ id: number }>;
}

test('kartu kavling menampilkan empat status riwayat rekap sebagai read-only non-kas', async ({ page, context }) => {
  await authenticate(page);
  const household = await createHousehold(context, 91);
  await page.route(`**/api/households/${household.id}/history`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        household_id: household.id,
        label: 'riwayat dari rekap, bukan kas',
        history: [
          { bill_month: '2026-08', semantic_status: 'paid_historical' },
          { bill_month: '2026-09', semantic_status: 'unpaid' },
          { bill_month: '2026-10', semantic_status: 'vacant_not_billed' },
          { bill_month: '2026-11', semantic_status: 'pre_occupancy_not_billed' }
        ]
      })
    });
  });

  await page.getByRole('button', { name: 'Lainnya', exact: true }).click();
  await page.getByRole('dialog', { name: 'Menu lainnya' }).getByRole('button', { name: 'Rumah', exact: true }).click();
  const card = page.locator('.household-card', { hasText: 'Kepala Fiktif 91' });
  await expect(card).toBeVisible();
  await card.getByRole('button', { name: 'Lihat riwayat rekap' }).click();

  await expect(card.getByText('riwayat dari rekap, bukan kas')).toBeVisible();
  await expect(card.getByText('Lunas menurut rekap')).toBeVisible();
  await expect(card.getByText('Belum bayar menurut rekap')).toBeVisible();
  await expect(card.getByText('Kosong tidak ditagih')).toBeVisible();
  await expect(card.getByText('Sebelum hunian tidak ditagih')).toBeVisible();
  await expect(card.locator('.monthly-history-panel').getByText(/Rp\s*\d/)).toHaveCount(0);
  await expect(card.getByRole('button', { name: 'Tutup riwayat rekap' })).toBeVisible();
});

test('kartu kavling membedakan ketiadaan riwayat dari status belum bayar', async ({ page, context }) => {
  await authenticate(page);
  const household = await createHousehold(context, 92);
  await page.route(`**/api/households/${household.id}/history`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ household_id: household.id, label: 'riwayat dari rekap, bukan kas', history: [] })
    });
  });

  await page.getByRole('button', { name: 'Lainnya', exact: true }).click();
  await page.getByRole('dialog', { name: 'Menu lainnya' }).getByRole('button', { name: 'Rumah', exact: true }).click();
  const card = page.locator('.household-card', { hasText: 'Kepala Fiktif 92' });
  await expect(card).toBeVisible();
  await card.getByRole('button', { name: 'Lihat riwayat rekap' }).click();
  await expect(card.getByText('Belum ada riwayat rekap untuk kavling ini. Ketiadaan data bukan status belum bayar.')).toBeVisible();
});

test('form status menjadi disclosure independen, menyimpan draft, dan menutup setelah berhasil', async ({ page, context }) => {
  await authenticate(page);
  const household = await createHousehold(context, 93);

  await page.getByRole('button', { name: 'Lainnya', exact: true }).click();
  await page.getByRole('dialog', { name: 'Menu lainnya' }).getByRole('button', { name: 'Rumah', exact: true }).click();
  const card = page.locator('.household-card', { hasText: 'Kepala Fiktif 93' });
  await expect(card).toBeVisible();

  const statusToggle = card.getByRole('button', { name: 'Catat perubahan status' });
  await expect(statusToggle).toHaveAttribute('aria-expanded', 'false');
  await expect(card.locator('.status-form')).toBeHidden();
  await expect(card.getByRole('button', { name: 'Tambah status' })).toHaveCount(0);

  await statusToggle.click();
  await expect(statusToggle).toHaveAttribute('aria-expanded', 'true');
  await expect(card.locator('.status-form')).toBeVisible();
  await card.locator('.status-form select').selectOption('kosong');
  await card.locator('.status-form input').fill('2027-01');

  await card.getByRole('button', { name: 'Lihat riwayat rekap' }).click();
  await expect(card.locator('.monthly-history-panel')).toBeVisible();
  await expect(card.locator('.status-form')).toBeVisible();
  const disclosureOrder = await card.locator('.monthly-history-panel, .status-form').evaluateAll((nodes) =>
    nodes.map((node) => node.classList.contains('monthly-history-panel') ? 'rekap' : 'status')
  );
  expect(disclosureOrder).toEqual(['rekap', 'status']);

  await statusToggle.click();
  await expect(card.locator('.status-form')).toBeHidden();
  await expect(card.locator('.monthly-history-panel')).toBeVisible();
  await statusToggle.click();
  await expect(card.locator('.status-form select')).toHaveValue('kosong');
  await expect(card.locator('.status-form input')).toHaveValue('2027-01');

  const statusResponse = page.waitForResponse((response) =>
    response.url().endsWith(`/api/households/${household.id}/status-changes`) && response.request().method() === 'POST'
  );
  await card.getByRole('button', { name: 'Tambah status' }).click();
  expect((await statusResponse).status()).toBe(201);
  await expect(card.locator('.status-form')).toBeHidden();
  await expect(statusToggle).toHaveAttribute('aria-expanded', 'false');
  await expect(card.locator('.status-history')).toContainText('2027-01: Kosong berpemilik');
});

test('kegagalan tambah status membiarkan panel dan isian tetap terbuka', async ({ page, context }) => {
  await authenticate(page);
  const household = await createHousehold(context, 94);
  await page.route(`**/api/households/${household.id}/status-changes`, async (route) => {
    await route.fulfill({
      status: 400,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'Sudah ada perubahan status pada bulan yang sama.' })
    });
  });

  await page.getByRole('button', { name: 'Lainnya', exact: true }).click();
  await page.getByRole('dialog', { name: 'Menu lainnya' }).getByRole('button', { name: 'Rumah', exact: true }).click();
  const card = page.locator('.household-card', { hasText: 'Kepala Fiktif 94' });
  await card.getByRole('button', { name: 'Catat perubahan status' }).click();
  await card.locator('.status-form select').selectOption('disita');
  await card.locator('.status-form input').fill('2027-02');
  await card.getByRole('button', { name: 'Tambah status' }).click();

  await expect(page.getByRole('alert')).toHaveText('Sudah ada perubahan status pada bulan yang sama.');
  await expect(card.locator('.status-form')).toBeVisible();
  await expect(card.getByRole('button', { name: 'Catat perubahan status' })).toHaveAttribute('aria-expanded', 'true');
  await expect(card.locator('.status-form select')).toHaveValue('disita');
  await expect(card.locator('.status-form input')).toHaveValue('2027-02');
});

test('membuka disclosure tidak mengubah tinggi kartu tetangga di grid desktop', async ({ page, context }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await authenticate(page);
  await createHousehold(context, 95);
  await createHousehold(context, 96);

  await page.locator('.side-nav').getByRole('button', { name: 'Rumah', exact: true }).click();
  const card = page.locator('.household-card', { hasText: 'Kepala Fiktif 95' });
  await expect(card).toBeVisible();
  const previous = card.locator('xpath=preceding-sibling::article[1]');
  const next = card.locator('xpath=following-sibling::article[1]');
  const targetBox = await card.boundingBox();
  const previousBox = await previous.boundingBox().catch(() => null);
  expect(targetBox).not.toBeNull();
  const neighbor = previousBox && targetBox && Math.abs(previousBox.y - targetBox.y) < 2 ? previous : next;
  const neighborBox = await neighbor.boundingBox();
  expect(neighborBox).not.toBeNull();
  expect(Math.abs((neighborBox?.y ?? 0) - (targetBox?.y ?? 1))).toBeLessThan(2);
  const heightBefore = neighborBox!.height;

  await card.getByRole('button', { name: 'Catat perubahan status' }).click();
  await expect(card.locator('.status-form')).toBeVisible();
  const heightAfter = (await neighbor.boundingBox())!.height;
  expect(heightAfter).toBe(heightBefore);
});

test('daftar kavling tidak scroll horizontal di 360 px termasuk saat teks 200 persen', async ({ page, context }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await authenticate(page);
  await createHousehold(context, 97);

  await page.locator('.bottom-nav').getByRole('button', { name: 'Lainnya', exact: true }).click();
  await page.getByRole('dialog', { name: 'Menu lainnya' }).getByRole('button', { name: 'Rumah', exact: true }).click();
  const card = page.locator('.household-card', { hasText: 'Kepala Fiktif 97' });
  await expect(card).toBeVisible();

  const overflowAtNormalText = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflowAtNormalText).toBeLessThanOrEqual(0);
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '32px';
  });
  await expect(card.getByRole('button', { name: 'Catat perubahan status' })).toBeVisible();
  const overflowAtLargeText = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflowAtLargeText).toBeLessThanOrEqual(0);
});
