import { mkdirSync } from 'node:fs';
import { expect, test as setup } from '@playwright/test';

const authFile = 'e2e/.auth/user.json';
const passphrase = 'passphrase-e2e-fiktif';

setup('autentikasi bendahara untuk e2e', async ({ page }) => {
  await page.goto('/');
  const usernameField = page.getByRole('textbox', { name: 'Username' });
  if (await usernameField.isVisible().catch(() => false)) {
    await usernameField.fill('bendahara');
  }
  const passphraseField = page.getByRole('textbox', { name: 'Passphrase' });
  await expect(passphraseField).toBeVisible();
  await passphraseField.fill(passphrase);
  await page.locator('form button[type="submit"]').click();
  await expect(page.getByRole('button', { name: 'Keluar', exact: true })).toBeVisible();
  mkdirSync('e2e/.auth', { recursive: true });
  await page.context().storageState({ path: authFile });
});
