import { expect, test, type Page } from '@playwright/test';

const originalPassphrase = 'passphrase-e2e-fiktif';
const rotatedPassphrase = 'passphrase-e2e-baru';
const authFile = 'e2e/.auth/user.json';
const helpText = 'Ganti passphrase akun Anda. Perangkat lain yang sedang masuk dengan akun ini akan dikeluarkan, perangkat ini tetap masuk.';
const oldHelpText = 'Ganti passphrase bendahara. Perangkat lain yang sedang masuk akan dikeluarkan, perangkat ini tetap masuk.';
const successText = 'Passphrase sudah diganti. Perangkat lain yang masuk dengan akun ini sudah dikeluarkan.';
const roleCredentials = {
  bendahara: { username: 'bendahara', passphrase: originalPassphrase },
  rt: { username: 'e2e.rt', passphrase: 'passphrase-e2e-rt-fiktif' },
  viewer: { username: 'e2e.viewer', passphrase: 'passphrase-e2e-viewer-fiktif' }
} as const;
type RoleName = keyof typeof roleCredentials;

function securityHelp(page: Page) {
  return page.locator('.account-security > .field-help');
}

async function openAccountPage(page: Page, role: RoleName) {
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Keluar', exact: true })).toBeVisible();
  if (role === 'viewer') {
    await page.locator('.bottom-nav').getByRole('button', { name: 'Akun saya', exact: true }).click();
  } else {
    await page.locator('.bottom-nav').getByRole('button', { name: 'Lainnya', exact: true }).click();
    await page.getByRole('dialog', { name: 'Menu lainnya' }).getByRole('button', { name: 'Akun saya', exact: true }).click();
  }
  await expect(page.getByRole('heading', { name: 'Keamanan akun' })).toBeVisible();
}

async function loginInPage(page: Page, role: RoleName) {
  const credentials = roleCredentials[role];
  await page.context().clearCookies();
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Masuk ke Kas RT-ku' })).toBeVisible();
  await page.locator('#username').fill(credentials.username);
  await page.locator('#passphrase').fill(credentials.passphrase);
  await page.getByRole('button', { name: 'Masuk', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Keluar', exact: true }).first()).toBeVisible();
}

async function openSettings(page: Page) {
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Keluar', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Lainnya', exact: true }).click();
  await page.getByRole('dialog', { name: 'Menu lainnya' }).getByRole('button', { name: 'Pengaturan', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Aturan buku kas RT' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Keamanan akun' })).toBeVisible();
}

test.describe.serial('ganti passphrase dari Pengaturan', () => {
  test.beforeAll(async ({ request }) => {
    const login = await request.post('/api/auth/login', {
      data: { username: 'bendahara', passphrase: originalPassphrase }
    });
    expect(login.status(), await login.text()).toBe(200);
    const cookie = (login.headers()['set-cookie'] ?? '').split(';')[0];
    const usersResponse = await request.get('/api/users', { headers: { cookie } });
    expect(usersResponse.status(), await usersResponse.text()).toBe(200);
    const existingUsers = await usersResponse.json() as Array<{ username: string }>;
    for (const role of ['rt', 'viewer'] as const) {
      const credentials = roleCredentials[role];
      if (existingUsers.some((user) => user.username === credentials.username)) {
        continue;
      }
      const created = await request.post('/api/users', {
        headers: { cookie, 'x-kasrt-request': 'users' },
        data: {
          username: credentials.username,
          displayName: role === 'rt' ? 'RT E2E Fiktif' : 'Viewer E2E Fiktif',
          role,
          passphrase: credentials.passphrase
        }
      });
      expect(created.status(), await created.text()).toBe(201);
    }
  });

  test('mengganti passphrase, mencabut token lama, lalu login dengan passphrase baru', async ({ page, request }) => {
    const cookiesBefore = await page.context().cookies('http://127.0.0.1:4177');
    const tokenBefore = cookiesBefore.find((cookie) => cookie.name === 'kasrt_session')?.value;
    expect(tokenBefore).toBeTruthy();

    await openSettings(page);
    await expect(securityHelp(page)).toHaveText(helpText);
    await expect(page.getByText(oldHelpText)).toHaveCount(0);
    await page.getByLabel('Passphrase saat ini').fill(originalPassphrase);
    await page.getByLabel('Passphrase baru', { exact: true }).fill(rotatedPassphrase);
    await page.getByLabel('Ulangi passphrase baru').fill(rotatedPassphrase);
    await page.getByRole('button', { name: 'Ganti passphrase' }).click();

    await expect(page.getByRole('status')).toHaveText(successText);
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

  test('konfirmasi yang berbeda tidak mengirim request, menandai kedua field, lalu reset saat submit ulang', async ({ page }) => {
    let requests = 0;
    let releaseRoute!: () => void;
    const routeGate = new Promise<void>((resolve) => { releaseRoute = resolve; });
    await page.route('**/api/auth/change-passphrase', async (route) => {
      requests += 1;
      await routeGate;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true })
      });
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
    const confirmField = page.getByLabel('Ulangi passphrase baru');
    await expect(newField).toHaveValue('');
    await expect(confirmField).toHaveValue('');
    await expect(newField).toBeFocused();
    await expect(newField).toHaveAttribute('aria-invalid', 'true');
    await expect(newField).toHaveAttribute('aria-errormessage', 'account-security-error');
    await expect(confirmField).toHaveAttribute('aria-invalid', 'true');
    await expect(confirmField).toHaveAttribute('aria-errormessage', 'account-security-error');

    await page.getByLabel('Passphrase saat ini').fill(originalPassphrase);
    await newField.fill(rotatedPassphrase);
    await confirmField.fill(rotatedPassphrase);
    await page.getByRole('button', { name: 'Ganti passphrase' }).click();

    await expect(page.getByRole('button', { name: 'Mengganti…' })).toBeDisabled();
    await expect(confirmField).not.toHaveAttribute('aria-invalid', 'true');
    await expect(confirmField).not.toHaveAttribute('aria-errormessage', 'account-security-error');
    releaseRoute();
    await expect(page.getByRole('status')).toHaveText(successText);
    expect(requests).toBe(1);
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
    const confirmField = page.getByLabel('Ulangi passphrase baru');
    await expect(confirmField).not.toHaveAttribute('aria-invalid', 'true');
    await expect(confirmField).not.toHaveAttribute('aria-errormessage', 'account-security-error');
  });

  test('error field new dan 429 dari server tidak menandai field konfirmasi', async ({ page }) => {
    let responseStatus = 400;
    let responseBody: Record<string, string> = { error: 'Passphrase minimal 8 karakter.', field: 'new' };
    await page.route('**/api/auth/change-passphrase', async (route) => {
      await route.fulfill({
        status: responseStatus,
        contentType: 'application/json',
        body: JSON.stringify(responseBody)
      });
    });

    await openSettings(page);
    await page.getByLabel('Passphrase saat ini').fill(originalPassphrase);
    await page.getByLabel('Passphrase baru', { exact: true }).fill(rotatedPassphrase);
    await page.getByLabel('Ulangi passphrase baru').fill(rotatedPassphrase);
    await page.getByRole('button', { name: 'Ganti passphrase' }).click();

    await expect(page.getByRole('alert')).toHaveText('Passphrase minimal 8 karakter.');
    const newField = page.getByLabel('Passphrase baru', { exact: true });
    const confirmField = page.getByLabel('Ulangi passphrase baru');
    await expect(newField).toBeFocused();
    await expect(newField).toHaveAttribute('aria-invalid', 'true');
    await expect(confirmField).not.toHaveAttribute('aria-invalid', 'true');
    await expect(confirmField).not.toHaveAttribute('aria-errormessage', 'account-security-error');

    responseStatus = 429;
    responseBody = { error: 'Terlalu banyak percobaan ganti passphrase. Coba lagi satu menit kemudian.' };
    await page.getByLabel('Passphrase saat ini').fill(originalPassphrase);
    await newField.fill(rotatedPassphrase);
    await confirmField.fill(rotatedPassphrase);
    await page.getByRole('button', { name: 'Ganti passphrase' }).click();

    await expect(page.getByRole('alert')).toHaveText('Terlalu banyak percobaan ganti passphrase. Coba lagi satu menit kemudian.');
    await expect(page.getByLabel('Passphrase saat ini')).toHaveAttribute('aria-invalid', 'true');
    await expect(confirmField).not.toHaveAttribute('aria-invalid', 'true');
    await expect(confirmField).not.toHaveAttribute('aria-errormessage', 'account-security-error');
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
    await expect(page.getByRole('status')).toHaveText(successText);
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
    await expect(page.getByText(oldHelpText)).toHaveCount(0);
    await expect(page.getByText(helpText)).toHaveCount(0);
  });

  test('copy netral peran tampil di Akun saya untuk Bendahara, RT, dan Viewer', async ({ page }) => {
    for (const role of ['bendahara', 'rt', 'viewer'] as const) {
      await loginInPage(page, role);
      await openAccountPage(page, role);
      await expect(securityHelp(page)).toHaveText(helpText);
      await expect(page.getByText(oldHelpText)).toHaveCount(0);
    }
  });
});
