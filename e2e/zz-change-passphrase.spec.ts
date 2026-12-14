import { expect, test, type Page } from '@playwright/test';

const originalPassphrase = 'passphrase-e2e-fiktif';
const rotatedPassphrase = 'passphrase-e2e-baru';
const authFile = 'e2e/.auth/user.json';

async function openSettings(page: Page) {
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Keluar', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Lainnya', exact: true }).click();
  await page.getByRole('dialog', { name: 'Menu lainnya' }).getByRole('button', { name: 'Pengaturan', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Aturan buku kas RT' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Keamanan akun' })).toBeVisible();
}

test.describe.serial('ganti passphrase dari Pengaturan', () => {
  test('mengganti passphrase, mencabut token lama, lalu login dengan passphrase baru', async ({ page, request }) => {
    const cookiesBefore = await page.context().cookies('http://127.0.0.1:4177');
    const tokenBefore = cookiesBefore.find((cookie) => cookie.name === 'kasrt_session')?.value;
    expect(tokenBefore).toBeTruthy();

    await openSettings(page);
    await page.getByLabel('Passphrase saat ini').fill(originalPassphrase);
    await page.getByLabel('Passphrase baru', { exact: true }).fill(rotatedPassphrase);
    await page.getByLabel('Ulangi passphrase baru').fill(rotatedPassphrase);
    await page.getByRole('button', { name: 'Ganti passphrase' }).click();

    await expect(page.getByRole('status')).toHaveText('Passphrase sudah diganti. Semua perangkat lain sudah dikeluarkan.');
    await expect(page.getByLabel('Passphrase saat ini')).toHaveValue('');
    await expect(page.getByLabel('Passphrase baru', { exact: true })).toHaveValue('');
    await expect(page.getByLabel('Ulangi passphrase baru')).toHaveValue('');
    await expect(page.getByRole('button', { name: 'Keluar', exact: true })).toBeVisible();

    const replayed = await request.get('http://127.0.0.1:4177/api/auth/session', {
      headers: { cookie: `kasrt_session=${tokenBefore}` }
    });
    expect(replayed.status()).toBe(401);

    await page.getByRole('button', { name: 'Keluar', exact: true }).first().click();
    await expect(page.getByRole('heading', { name: 'Masuk ke Kas RT-ku' })).toBeVisible();
    await page.getByRole('textbox', { name: 'Username' }).fill('bendahara');
    await page.getByRole('textbox', { name: 'Passphrase' }).fill(rotatedPassphrase);
    await page.locator('form button[type="submit"]').click();
    await expect(page.getByRole('button', { name: 'Keluar', exact: true })).toBeVisible();

    const restoreStatus = await page.evaluate(async ({ currentPassphrase, nextPassphrase }) => {
      const response = await fetch('/api/auth/change-passphrase', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-kasrt-request': 'change-passphrase'
        },
        body: JSON.stringify({ currentPassphrase, newPassphrase: nextPassphrase })
      });
      return response.status;
    }, { currentPassphrase: rotatedPassphrase, nextPassphrase: originalPassphrase });
    expect(restoreStatus).toBe(200);
    await page.context().storageState({ path: authFile });
  });

  test('konfirmasi yang berbeda tidak mengirim request, mengosongkan field, dan fokus ke passphrase baru', async ({ page }) => {
    let requests = 0;
    await page.route('**/api/auth/change-passphrase', async (route) => {
      requests += 1;
      await route.continue();
    });

    await openSettings(page);
    await page.getByLabel('Passphrase saat ini').fill(originalPassphrase);
    await page.getByLabel('Passphrase baru', { exact: true }).fill(rotatedPassphrase);
    await page.getByLabel('Ulangi passphrase baru').fill('konfirmasi-berbeda');
    await page.getByRole('button', { name: 'Ganti passphrase' }).click();

    await expect(page.getByRole('alert')).toHaveText('Konfirmasi passphrase tidak sama.');
    expect(requests).toBe(0);
    await expect(page.getByLabel('Passphrase saat ini')).toHaveValue('');
    const newField = page.getByLabel('Passphrase baru', { exact: true });
    await expect(newField).toHaveValue('');
    await expect(page.getByLabel('Ulangi passphrase baru')).toHaveValue('');
    await expect(newField).toBeFocused();
    await expect(newField).toHaveAttribute('aria-invalid', 'true');
    await expect(newField).toHaveAttribute('aria-errormessage', 'account-security-error');
  });

  test('error field current dari server tampil dan fokus ke passphrase saat ini', async ({ page }) => {
    await page.route('**/api/auth/change-passphrase', async (route) => {
      await route.fulfill({
        status: 400,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'Passphrase saat ini salah.', field: 'current' })
      });
    });

    await openSettings(page);
    await page.getByLabel('Passphrase saat ini').fill('salah-total');
    await page.getByLabel('Passphrase baru', { exact: true }).fill(rotatedPassphrase);
    await page.getByLabel('Ulangi passphrase baru').fill(rotatedPassphrase);
    await page.getByRole('button', { name: 'Ganti passphrase' }).click();

    await expect(page.getByRole('alert')).toHaveText('Passphrase saat ini salah.');
    const currentField = page.getByLabel('Passphrase saat ini');
    await expect(currentField).toBeFocused();
    await expect(currentField).toHaveAttribute('aria-invalid', 'true');
    await expect(currentField).toHaveValue('');
  });

  test('401 dari route ganti passphrase mengembalikan pengguna ke layar masuk', async ({ page }) => {
    await page.route('**/api/auth/change-passphrase', async (route) => {
      await route.fulfill({
        status: 401,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'Sesi tidak valid. Silakan masuk kembali.' })
      });
    });

    await openSettings(page);
    await page.getByLabel('Passphrase saat ini').fill(originalPassphrase);
    await page.getByLabel('Passphrase baru', { exact: true }).fill(rotatedPassphrase);
    await page.getByLabel('Ulangi passphrase baru').fill(rotatedPassphrase);
    await page.getByRole('button', { name: 'Ganti passphrase' }).click();

    await expect(page.getByRole('heading', { name: 'Masuk ke Kas RT-ku' })).toBeVisible();
  });

  test('saat pending tombol dan field disabled serta hanya ada satu request', async ({ page }) => {
    let requests = 0;
    await page.route('**/api/auth/change-passphrase', async (route) => {
      requests += 1;
      await new Promise((resolve) => setTimeout(resolve, 150));
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true })
      });
    });

    await openSettings(page);
    await page.getByLabel('Passphrase saat ini').fill(originalPassphrase);
    await page.getByLabel('Passphrase baru', { exact: true }).fill(rotatedPassphrase);
    await page.getByLabel('Ulangi passphrase baru').fill(rotatedPassphrase);
    const submit = page.getByRole('button', { name: 'Ganti passphrase' });
    await submit.click();

    const pendingButton = page.getByRole('button', { name: 'Mengganti…' });
    await expect(pendingButton).toBeDisabled();
    await expect(page.getByLabel('Passphrase saat ini')).toBeDisabled();
    await expect(page.getByLabel('Passphrase baru', { exact: true })).toBeDisabled();
    await expect(page.getByLabel('Ulangi passphrase baru')).toBeDisabled();
    await expect(page.getByRole('status')).toHaveText('Passphrase sudah diganti. Semua perangkat lain sudah dikeluarkan.');
    expect(requests).toBe(1);
  });

  test('mode demo hanya menampilkan catatan tanpa form ganti passphrase', async ({ page }) => {
    await page.route('**/api/auth/setup', async (route) => {
      if (route.request().method() !== 'GET') {
        await route.continue();
        return;
      }
      const response = await route.fetch();
      const body = await response.json() as { needsSetup: boolean; demoMode?: boolean };
      await route.fulfill({ response, json: { ...body, demoMode: true } });
    });

    await openSettings(page);
    await expect(page.getByRole('heading', { name: 'Keamanan akun' })).toBeVisible();
    await expect(page.getByText('Ganti passphrase tidak tersedia di mode demo.')).toBeVisible();
    await expect(page.getByLabel('Passphrase saat ini')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Ganti passphrase' })).toHaveCount(0);
    await expect(page.getByText('Ganti passphrase bendahara. Perangkat lain yang sedang masuk akan dikeluarkan, perangkat ini tetap masuk.')).toHaveCount(0);
  });
});
