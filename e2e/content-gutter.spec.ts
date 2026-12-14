import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';

const baseUrl = 'http://127.0.0.1:4177';
const rtCredentials = { username: 'e2e.rt', passphrase: 'passphrase-e2e-rt-fiktif' };
const desktopWidths = [960, 1024, 1280, 1440, 1710];
const intermediateWidths = [900, 930, 959];
const targetPages = ['Ringkasan', 'Rumah', 'Pembayaran', 'Kas', 'Laporan', 'Tunggakan', 'Pengaturan', 'Akun saya'];

type ShellMeasurement = {
  canvasLeft: number;
  canvasWidth: number;
  navRight: number | null;
  mainColumns: string;
};

async function ensureRtUser(context: BrowserContext) {
  const usersResponse = await context.request.get(`${baseUrl}/api/users`);
  expect(usersResponse.status(), await usersResponse.text()).toBe(200);
  const users = await usersResponse.json() as Array<{ username: string }>;
  if (users.some((user) => user.username === rtCredentials.username)) {
    return;
  }
  const created = await context.request.post(`${baseUrl}/api/users`, {
    headers: { 'x-kasrt-request': 'users' },
    data: {
      username: rtCredentials.username,
      displayName: 'RT E2E Fiktif',
      role: 'rt',
      passphrase: rtCredentials.passphrase
    }
  });
  expect(created.status(), await created.text()).toBe(201);
}

async function settleLayout(page: Page) {
  await page.evaluate(() => new Promise<void>((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  }));
}

async function openDesktopPage(page: Page, label: string) {
  const button = page.locator('.side-nav').getByRole('button', { name: label, exact: true });
  await button.click();
  await expect(button).toHaveAttribute('aria-current', 'page');
  await settleLayout(page);
}

async function measureShell(page: Page): Promise<ShellMeasurement> {
  return page.evaluate(() => {
    const canvas = document.querySelector('.page-canvas');
    const mainColumn = document.querySelector('.app-main-column');
    const sideNav = document.querySelector('.side-nav');
    if (!canvas || !mainColumn) {
      throw new Error('Elemen shell tidak ditemukan.');
    }
    const canvasRect = canvas.getBoundingClientRect();
    const navRect = sideNav?.getBoundingClientRect();
    return {
      canvasLeft: canvasRect.left,
      canvasWidth: canvasRect.width,
      navRight: navRect && navRect.width > 0 ? navRect.right : null,
      mainColumns: getComputedStyle(mainColumn).gridTemplateColumns
    };
  });
}

function trackCount(gridTemplateColumns: string): number {
  const normalized = gridTemplateColumns.trim();
  if (normalized === '' || normalized === 'none') {
    return 0;
  }
  return normalized.split(/\s+/).length;
}

function expectSingleTrack(measurement: ShellMeasurement, context: string) {
  expect(
    trackCount(measurement.mainColumns),
    `${context}: .app-main-column harus punya satu track, aktual ${measurement.mainColumns}`
  ).toBe(1);
}

async function expectDesktopGutter(page: Page, width: number, label: string, role: string) {
  const measurement = await measureShell(page);
  expect(measurement.navRight, `${role}/${label} @ ${width}px: sidebar desktop harus terlihat`).not.toBeNull();
  if (measurement.navRight === null) {
    return;
  }
  const expectedLeft = measurement.navRight + 20;
  expect(
    Math.abs(measurement.canvasLeft - expectedLeft),
    `${role}/${label} @ ${width}px: left canvas ${measurement.canvasLeft}, target ${expectedLeft}`
  ).toBeLessThanOrEqual(1);
  expectSingleTrack(measurement, `${role}/${label} @ ${width}px`);
}

async function expectIntermediateGutter(page: Page, width: number, label: string) {
  const measurement = await measureShell(page);
  expect(
    Math.abs(measurement.canvasLeft - 12),
    `${label} @ ${width}px: left canvas ${measurement.canvasLeft}, target 12`
  ).toBeLessThanOrEqual(1);
  expect(
    Math.abs(measurement.canvasWidth - (width - 24)),
    `${label} @ ${width}px: lebar canvas ${measurement.canvasWidth}, target ${width - 24}`
  ).toBeLessThanOrEqual(1);
  expectSingleTrack(measurement, `${label} @ ${width}px`);
}

async function measurePagesAsCurrentRole(page: Page, role: string) {
  for (const width of desktopWidths) {
    await page.setViewportSize({ width, height: 850 });
    await settleLayout(page);
    for (const label of targetPages) {
      await openDesktopPage(page, label);
      await expectDesktopGutter(page, width, label, role);
    }
  }
}

async function measureIntermediateWidths(page: Page) {
  for (const width of intermediateWidths) {
    await page.setViewportSize({ width, height: 850 });
    await settleLayout(page);
    await expectIntermediateGutter(page, width, 'Ringkasan');
  }
}

async function openRtSession(browser: Browser) {
  const rtContext = await browser.newContext({ viewport: { width: 1280, height: 850 } });
  const login = await rtContext.request.post(`${baseUrl}/api/auth/login`, { data: rtCredentials });
  expect(login.status(), await login.text()).toBe(200);
  const rtPage = await rtContext.newPage();
  await rtPage.goto('/');
  await expect(rtPage.locator('.side-nav')).toBeVisible();
  return { rtContext, rtPage };
}

test('gutter sidebar ke konten konsisten di semua halaman untuk bendahara dan RT', async ({ page, context, browser }) => {
  await ensureRtUser(context);
  await page.setViewportSize({ width: 1280, height: 850 });
  await page.goto('/');
  await expect(page.locator('.side-nav')).toBeVisible();

  await measurePagesAsCurrentRole(page, 'bendahara');
  await measureIntermediateWidths(page);

  await page.setViewportSize({ width: 390, height: 850 });
  await settleLayout(page);
  expectSingleTrack(await measureShell(page), 'Ringkasan @ 390px');

  const { rtContext, rtPage } = await openRtSession(browser);
  try {
    await measurePagesAsCurrentRole(rtPage, 'rt');
  } finally {
    await rtContext.close();
  }
});

test('mode demo memakai gutter dan track grid yang sama di desktop', async ({ page }) => {
  await page.route('**/api/auth/setup', async (route) => {
    if (route.request().method() !== 'GET') {
      await route.continue();
      return;
    }
    const response = await route.fetch();
    const body = await response.json() as { needsSetup: boolean; demoMode?: boolean };
    await route.fulfill({
      response,
      json: { ...body, demoMode: true }
    });
  });

  for (const width of desktopWidths) {
    await page.setViewportSize({ width, height: 850 });
    await page.goto('/');
    await expect(page.locator('.side-nav')).toBeVisible();
    await expect(page.locator('.demo-banner')).toBeVisible();
    await settleLayout(page);
    await expectDesktopGutter(page, width, 'Ringkasan mode demo', 'bendahara');
  }
});
