import { expect, test, type BrowserContext, type Page } from '@playwright/test';

const baseUrl = 'http://127.0.0.1:4177';

async function authenticate(page: Page) {
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Keluar' })).toBeVisible();
}

async function createHousehold(context: BrowserContext, overrides: Record<string, unknown>) {
  const response = await context.request.post(`${baseUrl}/api/households`, {
    data: {
      house_number: 45,
      house_letter: '',
      head_name: 'Kepala Fiktif 45',
      wa_phone: '081200000045',
      billing_start_month: '2026-10',
      opening_arrears_months: 0,
      ...overrides
    }
  });
  expect(response.ok(), await response.text()).toBeTruthy();
  return response.json() as Promise<{ id: number }>;
}

test('halaman Rumah menampilkan pesan guard saat kavling punya catatan pengingat WA', async ({ page, context }) => {
  await authenticate(page);
  const household = await createHousehold(context, {});
  const reminder = await context.request.post(`${baseUrl}/api/households/${household.id}/reminders`, {
    data: { kind: 'reminder', message: 'Pengingat fiktif untuk tes hapus kavling' }
  });
  expect(reminder.status()).toBe(201);

  const listResponse = page.waitForResponse((response) => response.url().includes('/api/households') && response.ok());
  await page.getByRole('button', { name: 'Lainnya', exact: true }).click();
  await page.getByRole('dialog', { name: 'Menu lainnya' }).getByRole('button', { name: 'Rumah', exact: true }).click();
  await listResponse;
  const card = page.locator('.household-card', { hasText: 'Kepala Fiktif 45' });
  await expect(card).toBeVisible();

  page.once('dialog', (dialog) => {
    void dialog.accept();
  });
  const deleteResponsePromise = page.waitForResponse((response) =>
    response.url().endsWith(`/api/households/${household.id}`) && response.request().method() === 'DELETE'
  );
  await card.getByRole('button', { name: 'Hapus' }).click();
  const deleteResponse = await deleteResponsePromise;
  expect(deleteResponse.status()).toBe(400);

  await expect(page.getByRole('alert')).toHaveText('Kavling yang sudah memiliki catatan pengingat WA tidak dapat dihapus.');
  await expect(page.getByRole('alert')).not.toHaveText('Permintaan gagal.');
  await expect(card).toBeVisible();
});
