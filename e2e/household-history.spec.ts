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
