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

  const banner = page.getByText('Mode demo: seluruh data fiktif. Akun demo ada di README.');
  await expect(banner).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Masuk ke Kas RT-ku' })).toBeVisible();

  await page.getByRole('textbox', { name: 'Username' }).fill('bendahara');
  await page.getByRole('textbox', { name: 'Passphrase' }).fill('passphrase-e2e-fiktif');
  await page.locator('form button[type="submit"]').click();
  await expect(page.getByRole('button', { name: 'Keluar', exact: true })).toBeVisible();
  await expect(banner).toBeVisible();

  await page.getByRole('button', { name: 'Lainnya', exact: true }).click();
  await page.getByRole('dialog', { name: 'Menu lainnya' }).getByRole('button', { name: 'Rumah', exact: true }).click();
  await expect(banner).toBeVisible();
});

test('banner demo tidak tampil saat flag setup false', async ({ page }) => {
  await overrideSetupResponse(page, false);
  await page.goto('/');

  await expect(page.getByRole('button', { name: 'Keluar', exact: true })).toBeVisible();
  await expect(page.getByText('Mode demo: seluruh data fiktif. Akun demo ada di README.')).toHaveCount(0);
});

test('banner demo desktop berada di atas konten dan terlihat tanpa scroll', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await overrideSetupResponse(page, true);
  await page.goto('/');

  await expect(page.getByRole('button', { name: 'Keluar', exact: true })).toBeVisible();
  const banner = page.getByText('Mode demo: seluruh data fiktif. Akun demo ada di README.');
  await expect(banner).toBeInViewport();

  const bannerBox = await banner.boundingBox();
  const mainBox = await page.locator('.page-canvas').boundingBox();
  const sideBox = await page.locator('.side-nav').boundingBox();
  expect(bannerBox).not.toBeNull();
  expect(mainBox).not.toBeNull();
  expect(sideBox).not.toBeNull();
  if (!bannerBox || !mainBox || !sideBox) {
    throw new Error('Bounding box layout demo tidak tersedia.');
  }

  expect(bannerBox.y + bannerBox.height).toBeLessThanOrEqual(mainBox.y);
  expect(bannerBox.y + bannerBox.height).toBeLessThanOrEqual(800);
  expect(sideBox.x + sideBox.width).toBeLessThanOrEqual(bannerBox.x);
});
