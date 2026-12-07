import { expect, test, type Page } from '@playwright/test';

async function overrideSetupResponse(page: Page, demoMode: boolean) {
  await page.route('**/api/auth/setup', async (route) => {
    if (route.request().method() !== 'GET') {
      await route.continue();
      return;
    }
    const response = await route.fetch();
    const body = await response.json() as { needsSetup: boolean; demoMode?: boolean };
    await route.fulfill({
      response,
      json: { ...body, demoMode }
    });
  });
}

test('banner demo mengikuti flag setup pada layar login dan setelah login', async ({ page, context }) => {
  await overrideSetupResponse(page, true);
  await context.clearCookies();
  await page.goto('/');

  const banner = page.getByText('Mode demo: seluruh data fiktif. Passphrase demo ada di README.');
  await expect(banner).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Masuk sebagai bendahara' })).toBeVisible();

  await page.getByRole('textbox', { name: 'Passphrase' }).fill('passphrase-e2e-fiktif');
  await page.locator('form button[type="submit"]').click();
  await expect(page.getByRole('button', { name: 'Keluar' })).toBeVisible();
  await expect(banner).toBeVisible();

  await page.getByRole('button', { name: 'Rumah', exact: true }).click();
  await expect(banner).toBeVisible();
});

test('banner demo tidak tampil saat flag setup false', async ({ page }) => {
  await overrideSetupResponse(page, false);
  await page.goto('/');

  await expect(page.getByRole('button', { name: 'Keluar' })).toBeVisible();
  await expect(page.getByText('Mode demo: seluruh data fiktif. Passphrase demo ada di README.')).toHaveCount(0);
});
