import { expect, test, type Page } from '@playwright/test';

const baseUrl = 'http://127.0.0.1:4177';

async function authenticate(page: Page) {
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Keluar', exact: true })).toBeVisible();
}

test('409 confirm ulang dari draft basi tetap menampilkan penjelasan setelah read-only', async ({ page, context }) => {
  await authenticate(page);
  await page.getByRole('button', { name: 'Lainnya', exact: true }).click();
  await page.getByRole('dialog', { name: 'Menu lainnya' }).getByRole('button', { name: 'Pengaturan', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Tetapkan saldo awal' })).toBeVisible();

  await page.getByLabel('Bulan buku pertama').fill('2026-01');
  await page.getByLabel('Saldo Rekening BCA (Rp)').fill('1');
  await page.getByLabel('Saldo Cash (Rp)').fill('1');

  const confirm = await context.request.post(`${baseUrl}/api/cash-opening/confirm`, {
    data: { month: '2026-01', balances: { bca: 1_000_000_000, cash: 50_000_000 } }
  });
  expect(confirm.status(), await confirm.text()).toBe(201);

  page.once('dialog', (dialog) => void dialog.accept());
  await page.getByRole('button', { name: 'Konfirmasi kedua saldo awal' }).click();

  await expect(page.getByText('Terkunci', { exact: true })).toBeVisible();
  await expect(page.getByText('Saldo awal sudah dikonfirmasi. Data terbaru dimuat ulang; gunakan alur Koreksi saldo di halaman Kas bila perlu penyesuaian.')).toBeVisible();
});
