import { expect, test, type Browser, type BrowserContext, type Locator, type Page } from '@playwright/test';

const baseUrl = 'http://127.0.0.1:4177';

async function authenticate(page: Page) {
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Keluar', exact: true })).toBeVisible();
}

const extraRoleCredentials = {
  rt: { username: 'e2e.rt', passphrase: 'passphrase-e2e-rt-fiktif' },
  viewer: { username: 'e2e.viewer', passphrase: 'passphrase-e2e-viewer-fiktif' }
} as const;
type ExtraRole = keyof typeof extraRoleCredentials;

async function ensureExtraRoleUsers(context: BrowserContext) {
  const usersResponse = await context.request.get(`${baseUrl}/api/users`);
  expect(usersResponse.status(), await usersResponse.text()).toBe(200);
  const users = await usersResponse.json() as Array<{ username: string }>;
  for (const role of Object.keys(extraRoleCredentials) as ExtraRole[]) {
    const credentials = extraRoleCredentials[role];
    if (users.some((user) => user.username === credentials.username)) {
      continue;
    }
    const created = await context.request.post(`${baseUrl}/api/users`, {
      headers: { 'x-kasrt-request': 'users' },
      data: {
        username: credentials.username,
        displayName: role === 'rt' ? 'RT E2E Fiktif' : 'Viewer E2E Fiktif',
        role,
        passphrase: credentials.passphrase
      }
    });
    expect(created.status(), await created.text()).toBe(201);
  }
}

async function openExtraRolePage(browser: Browser, role: ExtraRole) {
  const roleContext = await browser.newContext({
    baseURL: baseUrl,
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true
  });
  const login = await roleContext.request.post(`${baseUrl}/api/auth/login`, {
    data: extraRoleCredentials[role]
  });
  expect(login.status(), await login.text()).toBe(200);
  const rolePage = await roleContext.newPage();
  await rolePage.goto('/');
  await expect(rolePage.getByRole('button', { name: 'Keluar', exact: true }).first()).toBeVisible();
  return { roleContext, rolePage };
}

async function openMoreSheet(page: Page) {
  const moreButton = page.locator('.bottom-nav').getByRole('button', { name: 'Lainnya', exact: true });
  await moreButton.press('Enter');
  const sheet = page.getByRole('dialog', { name: 'Menu lainnya' });
  await expect(sheet).toBeVisible();
  return { moreButton, sheet };
}

async function expectSheetClosedAndMoreFocused(sheet: Locator, moreButton: Locator) {
  await expect(sheet).toBeHidden();
  await expect(moreButton).toBeFocused();
  await expect(moreButton).toHaveAttribute('aria-expanded', 'false');
}

async function clickSheetScrimOutsidePanel(page: Page) {
  const point = await page.evaluate(() => {
    const scrim = document.querySelector('.sheet-scrim');
    const panel = document.querySelector('.more-sheet');
    if (!scrim || !panel) {
      throw new Error('Scrim atau panel sheet tidak ditemukan.');
    }
    const scrimBox = scrim.getBoundingClientRect();
    const panelBox = panel.getBoundingClientRect();
    for (let y = scrimBox.top + 2; y < scrimBox.bottom - 2; y += 10) {
      for (let x = scrimBox.left + 2; x < scrimBox.right - 2; x += 10) {
        const insidePanel = x >= panelBox.left && x <= panelBox.right && y >= panelBox.top && y <= panelBox.bottom;
        if (!insidePanel && document.elementFromPoint(x, y) === scrim) {
          return { x, y };
        }
      }
    }
    throw new Error('Tidak ada titik scrim di luar panel sheet.');
  });
  await page.mouse.click(point.x, point.y);
}

function todayString(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function currentBookMonth(date: string): string {
  const [year, month, day] = date.split('-').map(Number);
  const result = new Date(year, month - 1, 1);
  if (day > 24) {
    result.setMonth(result.getMonth() + 1);
  }
  return `${result.getFullYear()}-${String(result.getMonth() + 1).padStart(2, '0')}`;
}

async function ensureCashOpening(context: BrowserContext) {
  const response = await context.request.post(`${baseUrl}/api/cash-opening/confirm`, {
    data: { month: '2026-01', balances: { bca: 1_000_000_000, cash: 50_000_000 } }
  });
  expect([201, 409], await response.text()).toContain(response.status());
}

async function seedCashTransactions(context: BrowserContext) {
  const today = todayString();
  const period = currentBookMonth(today);
  const income = await context.request.post(`${baseUrl}/api/cash-transactions`, {
    data: {
      txDate: today,
      kind: 'other_income',
      accountId: 'bca',
      description: 'pemasukan fiktif e2e',
      amountSen: 15_000_000,
      period,
      idempotencyKey: `e2e-summary-income-${today}`
    }
  });
  expect([200, 201], await income.text()).toContain(income.status());

  const expense = await context.request.post(`${baseUrl}/api/cash-transactions`, {
    data: {
      txDate: today,
      kind: 'expense',
      accountId: 'cash',
      categoryId: 4,
      description: 'pengeluaran fiktif e2e',
      amountSen: 5_000_000,
      period,
      idempotencyKey: `e2e-summary-expense-${today}`
    }
  });
  expect([200, 201], await expense.text()).toContain(expense.status());
}

test('modul kas tampil di Ringkasan dengan grafik, akun, transaksi, dan pencarian kavling', async ({ page, context }) => {
  await ensureCashOpening(context);
  await seedCashTransactions(context);

  const household = await context.request.post(`${baseUrl}/api/households`, {
    data: {
      house_number: 88,
      house_letter: '',
      head_name: 'Kepala Fiktif 88',
      wa_phone: null,
      billing_start_month: '2026-01',
      opening_arrears_months: 2
    }
  });
  expect([200, 201, 400], await household.text()).toContain(household.status());

  await authenticate(page);

  await expect(page.getByRole('heading', { name: 'Saldo kas RT' })).toBeVisible();
  await expect(page.getByText('Saldo awal', { exact: true }).first()).toBeVisible();
  await expect(page.locator('.summary-cash-metrics').getByText('Masuk', { exact: true })).toBeVisible();
  await expect(page.locator('.summary-cash-metrics').getByText('Keluar', { exact: true })).toBeVisible();

  await expect(page.getByRole('heading', { name: 'Transaksi terakhir' })).toBeVisible();
  await expect(page.getByText('Pemasukan lain').first()).toBeVisible();

  await expect(page.locator('.summary-accounts-table .summary-account-label', { hasText: 'Rekening BCA' })).toBeVisible();

  const details = page.locator('.summary-chart-details summary');
  await details.click();
  await expect(page.locator('.summary-chart-details table')).toBeVisible();
  await expect(page.locator('.summary-chart-details table').getByText('Belum terjadi').first()).toBeVisible();

  const chartButtons = page.locator('.summary-chart-day');
  expect(await chartButtons.count()).toBeGreaterThan(25);
  await chartButtons.first().click();
  await expect(page.locator('.summary-chart-selection')).toBeVisible();

  await expect(page.getByRole('button', { name: 'Lihat buku kas' }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Laporan kas' }).first()).toBeVisible();

  await expect(page.getByText(/Jatuh tempo/).first()).toBeVisible();

  const search = page.getByLabel('Cari kavling');
  await search.fill('88');
  await expect(page.locator('.summary-search-list').getByRole('button', { name: 'Kavling 88' })).toBeVisible();
  await search.fill('99');
  await expect(page.getByText(/Tidak ada kavling yang cocok/)).toBeVisible();
});

test('memilih hasil pencarian membuka Rumah dengan kavling tersorot', async ({ page }) => {
  await authenticate(page);
  await page.getByLabel('Cari kavling').fill('88');
  const result = page.locator('.summary-search-list').getByRole('button', { name: 'Kavling 88' });
  await expect(result).toBeVisible();
  await result.click();

  await expect(page.getByRole('heading', { name: 'Data kavling dan status penghunian' })).toBeVisible();
  const focused = page.locator('.household-card-focused');
  await expect(focused).toBeVisible();
  await expect(focused).toContainText('88');
});

test('CTA Lihat buku kas membuka halaman Kas periode sama', async ({ page, context }) => {
  await ensureCashOpening(context);
  await authenticate(page);

  await expect(page.getByRole('heading', { name: 'Saldo kas RT' })).toBeVisible();
  await page.getByRole('button', { name: 'Lihat buku kas' }).first().click();
  await expect(page.getByRole('heading', { name: 'Transaksi kas dua akun' })).toBeVisible();
});

test('CTA Laporan kas membuka laporan dengan bulan yang sama', async ({ page, context }) => {
  await ensureCashOpening(context);
  await authenticate(page);

  await expect(page.getByRole('heading', { name: 'Saldo kas RT' })).toBeVisible();
  await page.getByRole('button', { name: 'Laporan kas' }).first().click();
  await expect(page.getByRole('heading', { name: 'Laporan kas bulanan', exact: true })).toBeVisible();
  await expect(page.locator('#report-month')).toHaveValue(currentBookMonth(todayString()));
});

test('tautan ringkasan berpindah halaman dan urutan modul mobile sesuai handoff', async ({ page, context }) => {
  await ensureCashOpening(context);
  await seedCashTransactions(context);
  await authenticate(page);

  await expect(page.getByRole('heading', { name: 'Saldo kas RT' })).toBeVisible();

  await page.getByRole('button', { name: '+ Catat pembayaran', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Entri pembayaran' })).toBeVisible();

  await page.getByRole('button', { name: 'Ringkasan', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Saldo kas RT' })).toBeVisible();
  await page.getByRole('button', { name: 'Lihat daftar tagihan', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Siapa yang perlu diingatkan lebih dulu?' })).toBeVisible();

  await page.getByRole('button', { name: 'Ringkasan', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Saldo kas RT' })).toBeVisible();
  await page.getByRole('button', { name: 'Lihat buku kas', exact: true }).first().click();
  await expect(page.getByRole('heading', { name: 'Transaksi kas dua akun' })).toBeVisible();

  await page.getByRole('button', { name: 'Ringkasan', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Saldo kas RT' })).toBeVisible();

  const order = await page.evaluate(() => {
    const yOf = (el: Element | null) => (el ? el.getBoundingClientRect().top + window.scrollY : null);
    return {
      duesKpi: yOf(document.querySelector('.summary-kpi-dues')),
      cashKpi: yOf(document.querySelector('.summary-kpi-cash')),
      arrearsKpi: yOf(document.querySelector('.summary-kpi-arrears')),
      topArrears: yOf(document.querySelector('.summary-top-panel')),
      cashPanel: yOf(document.querySelector('.summary-cash-panel')),
      recent: yOf(document.querySelector('.summary-recent-panel')),
      accounts: yOf(document.querySelector('.summary-accounts-panel')),
      expenses: yOf(document.querySelector('.summary-expense-panel'))
    };
  });

  expect(order.duesKpi).not.toBeNull();
  expect(order.cashKpi).not.toBeNull();
  expect(order.arrearsKpi).not.toBeNull();
  expect(order.topArrears).not.toBeNull();
  expect(order.cashPanel).not.toBeNull();
  expect(order.recent).not.toBeNull();
  expect(order.accounts).not.toBeNull();
  expect(order.expenses).not.toBeNull();
  expect(order.duesKpi!).toBeLessThan(order.cashKpi!);
  expect(order.cashKpi!).toBeLessThan(order.arrearsKpi!);
  expect(order.arrearsKpi!).toBeLessThan(order.topArrears!);
  expect(order.topArrears!).toBeLessThan(order.cashPanel!);
  expect(order.cashPanel!).toBeLessThan(order.recent!);
  expect(order.recent!).toBeLessThan(order.accounts!);
  expect(order.accounts!).toBeLessThan(order.expenses!);
});

test('bottom nav mobile punya empat slot dan sheet Lainnya bisa dipakai dengan keyboard', async ({ page }) => {
  await authenticate(page);

  const nav = page.locator('.bottom-nav');
  await expect(nav.getByRole('button')).toHaveCount(4);
  await expect(nav.getByRole('button', { name: 'Ringkasan', exact: true })).toBeVisible();
  await expect(nav.getByRole('button', { name: 'Pembayaran', exact: true })).toBeVisible();
  await expect(nav.getByRole('button', { name: 'Tunggakan', exact: true })).toBeVisible();
  const moreButton = nav.getByRole('button', { name: 'Lainnya', exact: true });
  await expect(moreButton).toBeVisible();

  await moreButton.press('Enter');
  const sheet = page.getByRole('dialog', { name: 'Menu lainnya' });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Tutup', exact: true })).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(sheet.getByRole('button', { name: 'Impor', exact: true })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(sheet.getByRole('button', { name: 'Tutup', exact: true })).toBeFocused();
  await expect(sheet.getByRole('button', { name: 'Rumah', exact: true })).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Kas', exact: true })).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Laporan', exact: true })).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Pengaturan', exact: true })).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Impor', exact: true })).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await expect(moreButton).toBeFocused();

  await moreButton.press('Enter');
  await expect(sheet).toBeVisible();
  await sheet.getByRole('button', { name: 'Pengaturan', exact: true }).press('Enter');
  await expect(page.getByRole('heading', { name: 'Aturan buku kas RT' })).toBeVisible();
  await expect(sheet).toBeHidden();
  await expect(moreButton).toBeFocused();
  await expect(moreButton).toHaveAttribute('aria-expanded', 'false');
  await expect(moreButton).toHaveAttribute('aria-current', 'page');
});

test('sheet Lainnya mengembalikan fokus saat ditutup lewat tombol Tutup', async ({ page }) => {
  await authenticate(page);
  const { moreButton, sheet } = await openMoreSheet(page);

  await sheet.getByRole('button', { name: 'Tutup', exact: true }).click();

  await expectSheetClosedAndMoreFocused(sheet, moreButton);
});

test('sheet Lainnya mengembalikan fokus saat ditutup lewat scrim', async ({ page }) => {
  await authenticate(page);
  const { moreButton, sheet } = await openMoreSheet(page);

  await clickSheetScrimOutsidePanel(page);

  await expectSheetClosedAndMoreFocused(sheet, moreButton);
});

test('klik di dalam panel sheet Lainnya tidak menutup sheet', async ({ page }) => {
  await authenticate(page);
  const { sheet } = await openMoreSheet(page);

  await sheet.getByRole('heading', { name: 'Menu lainnya', exact: true }).click();

  await expect(sheet).toBeVisible();
});

test('navigasi bottom nav mobile mempertahankan fokus di tombol yang dipilih', async ({ page }) => {
  await authenticate(page);
  const nav = page.locator('.bottom-nav');
  const cases = [
    { label: 'Pembayaran', heading: 'Entri pembayaran' },
    { label: 'Tunggakan', heading: 'Siapa yang perlu diingatkan lebih dulu?' },
    { label: 'Ringkasan', heading: 'Saldo kas RT' }
  ];

  for (const item of cases) {
    const button = nav.getByRole('button', { name: item.label, exact: true });
    await button.press('Enter');
    await expect(page.getByRole('heading', { name: item.heading })).toBeVisible();
    await expect(button).toBeFocused();
    await expect(button).toHaveAttribute('aria-current', 'page');
  }
});

test('navigasi side nav desktop mempertahankan fokus di tombol yang dipilih', async ({ page }) => {
  await authenticate(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  const sideNav = page.locator('.side-nav');
  await expect(sideNav).toBeVisible();

  const paymentButton = sideNav.getByRole('button', { name: 'Pembayaran', exact: true });
  await paymentButton.press('Enter');
  await expect(page.getByRole('heading', { name: 'Entri pembayaran' })).toBeVisible();
  await expect(paymentButton).toBeFocused();
  await expect(paymentButton).toHaveAttribute('aria-current', 'page');

  const settingsButton = sideNav.getByRole('button', { name: 'Pengaturan', exact: true });
  await settingsButton.press('Enter');
  await expect(page.getByRole('heading', { name: 'Aturan buku kas RT' })).toBeVisible();
  await expect(settingsButton).toBeFocused();
  await expect(settingsButton).toHaveAttribute('aria-current', 'page');
});

test('sheet Lainnya mengembalikan fokus saat ditutup untuk RT dan Viewer', async ({ context, browser }) => {
  await ensureExtraRoleUsers(context);

  for (const role of ['rt', 'viewer'] as const) {
    const { roleContext, rolePage } = await openExtraRolePage(browser, role);
    try {
      const { moreButton, sheet } = await openMoreSheet(rolePage);
      await sheet.getByRole('button', { name: 'Tutup', exact: true }).click();
      await expectSheetClosedAndMoreFocused(sheet, moreButton);
    } finally {
      await roleContext.close();
    }
  }
});

test('mode reduced transparency memakai panel solid fallback', async ({ page, context }) => {
  await ensureCashOpening(context);
  await seedCashTransactions(context);
  const household = await context.request.post(`${baseUrl}/api/households`, {
    data: {
      house_number: 88,
      house_letter: '',
      head_name: 'Kepala Fiktif 88',
      wa_phone: null,
      billing_start_month: '2026-01',
      opening_arrears_months: 2
    }
  });
  expect([200, 201, 400], await household.text()).toContain(household.status());

  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-transparency', value: 'reduce' }]
  });
  await authenticate(page);
  await expect(page.getByRole('heading', { name: 'Saldo kas RT' })).toBeVisible();

  const panel = page.locator('.summary-kpi').first();
  await expect(panel).toHaveCSS('background-color', 'rgb(241, 248, 254)');
  await expect(panel).toHaveCSS('backdrop-filter', 'none');
});
