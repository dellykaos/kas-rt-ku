import { expect, test, type BrowserContext, type Page } from '@playwright/test';

const baseUrl = 'http://127.0.0.1:4177';
async function authenticate(page: Page) {
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Keluar', exact: true })).toBeVisible();
}

async function openReportPage(page: Page) {
  await page.getByRole('button', { name: 'Lainnya', exact: true }).click();
  await page.getByRole('dialog', { name: 'Menu lainnya' }).getByRole('button', { name: 'Laporan', exact: true }).click();
}

async function openSettingsPage(page: Page) {
  await page.getByRole('button', { name: 'Lainnya', exact: true }).click();
  await page.getByRole('dialog', { name: 'Menu lainnya' }).getByRole('button', { name: 'Pengaturan', exact: true }).click();
}

async function seedReportData(context: BrowserContext) {
  const settings = await context.request.put(`${baseUrl}/api/settings`, {
    data: {
      bca_account_no: 'SENTINEL_NO_REKENING_FIKTIF',
      bca_account_name: 'SENTINEL_NAMA_PEMILIK_REKENING_FIKTIF',
      treasurer_name: 'Bendahara Fiktif',
      deputy_name: 'Wakil Fiktif',
      ketua_rt_name: 'Ketua Fiktif',
      report_kop_line_1: 'Rukun Tetangga Fiktif',
      report_kop_line_2: 'Perumahan Fiktif',
      report_title_name: 'Perumahan Fiktif'
    }
  });
  expect(settings.ok(), await settings.text()).toBeTruthy();

  const openingBefore = await context.request.get(`${baseUrl}/api/cash-opening`);
  expect(openingBefore.ok()).toBeTruthy();
  const openingBeforeBody = await openingBefore.json() as { status: 'unconfigured' | 'confirmed' };
  if (openingBeforeBody.status === 'unconfigured') {
    const opening = await context.request.post(`${baseUrl}/api/cash-opening/confirm`, {
      data: { month: '2026-01', balances: { bca: 1_000_000_000, cash: 5_000_000 } }
    });
    expect(opening.ok(), await opening.text()).toBeTruthy();
  }

  const existingHouseholds = await context.request.get(`${baseUrl}/api/households`);
  expect(existingHouseholds.ok()).toBeTruthy();
  const householdRows = await existingHouseholds.json() as Array<{ id: number; label: string }>;
  const householdByLabel = new Map(householdRows.map((row) => [row.label, row]));
  let payingHouseholdId = 0;
  const reportHouseNumbers = [
    ...Array.from({ length: 37 }, (_, index) => 51 + index),
    ...Array.from({ length: 9 }, (_, index) => 89 + index)
  ];
  for (const number of reportHouseNumbers) {
    const label = number === 56 ? '56A' : `${number}I`;
    const existing = householdByLabel.get(label);
    if (existing) {
      if (number === 56) {
        payingHouseholdId = existing.id;
      }
      continue;
    }
    const household = await context.request.post(`${baseUrl}/api/households`, {
      data: {
        house_number: number,
        house_letter: number === 56 ? 'A' : 'I',
        head_name: number === 56 ? 'SENTINEL_NAMA_KK_FIKTIF' : `Kepala Fiktif ${number}`,
        wa_phone: number === 56 ? '0812-0000-0000' : null,
        billing_start_month: '2026-01',
        opening_arrears_months: 0
      }
    });
    expect(household.ok(), await household.text()).toBeTruthy();
    const body = await household.json() as { id: number; label: string };
    householdByLabel.set(body.label, body);
    if (number === 56) {
      payingHouseholdId = body.id;
    }
  }

  const payment = await context.request.post(`${baseUrl}/api/payments`, {
    data: {
      household_id: payingHouseholdId,
      paid_on: '2026-01-05',
      months_count: 1,
      method: 'transfer',
      account_id: 'bca',
      idempotency_key: 'report-e2e-payment-56A'
    }
  });
  expect(payment.ok(), await payment.text()).toBeTruthy();

  const categories = await context.request.get(`${baseUrl}/api/expense-categories`);
  expect(categories.ok()).toBeTruthy();
  const categoryRows = await categories.json() as Array<{ id: number; name: string }>;
  const categoryId = categoryRows.find((row) => row.name === 'Token listrik')?.id ?? categoryRows[0].id;

  for (let index = 0; index < 35; index += 1) {
    const day = String(3 + (index % 18)).padStart(2, '0');
    const response = await context.request.post(`${baseUrl}/api/cash-transactions`, {
      data: {
        txDate: `2026-01-${day}`,
        kind: 'expense',
        accountId: index % 4 === 0 ? 'cash' : 'bca',
        categoryId,
        description: index === 0 ? '=HYPERLINK("https://jahat.invalid","x")' : `Pengeluaran fiktif ${index + 1}`,
        amountSen: 1_000_000 + index * 1000,
        period: '2026-01',
        idempotencyKey: `report-e2e-expense-${index}`
      }
    });
    expect(response.ok(), await response.text()).toBeTruthy();
  }

  const income = await context.request.post(`${baseUrl}/api/cash-transactions`, {
    data: {
      txDate: '2026-01-06',
      kind: 'other_income',
      accountId: 'bca',
      description: 'Parkir rumah kosong fiktif',
      amountSen: 15_000_000,
      period: '2026-01',
      idempotencyKey: 'report-e2e-income'
    }
  });
  expect(income.ok(), await income.text()).toBeTruthy();

  const transfer = await context.request.post(`${baseUrl}/api/cash-transactions`, {
    data: {
      txDate: '2026-01-08',
      kind: 'transfer',
      accountId: 'bca',
      transferToAccountId: 'cash',
      description: 'Pindah dana fiktif',
      amountSen: 50_000_000,
      period: '2026-01',
      idempotencyKey: 'report-e2e-transfer'
    }
  });
  expect(transfer.ok(), await transfer.text()).toBeTruthy();
}

function jakartaDateParts(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(date);
  const value = Object.fromEntries(parts.filter((part) => part.type !== 'literal').map((part) => [part.type, part.value]));
  return {
    year: Number(value.year),
    month: Number(value.month),
    day: Number(value.day),
    date: `${value.year}-${value.month}-${value.day}`
  };
}

function reportMonthForDate(parts: ReturnType<typeof jakartaDateParts>) {
  const monthIndex = parts.month - 1 + (parts.day >= 25 ? 1 : 0);
  const date = new Date(parts.year, monthIndex, 1);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

async function seedNarrowReversalData(context: BrowserContext) {
  await seedReportData(context);
  const today = jakartaDateParts();
  const month = reportMonthForDate(today);
  const categories = await context.request.get(`${baseUrl}/api/expense-categories`);
  expect(categories.ok()).toBeTruthy();
  const categoryRows = await categories.json() as Array<{ id: number; name: string }>;
  const categoryId = categoryRows.find((row) => row.name === 'Token listrik')?.id ?? categoryRows[0].id;

  const expense = await context.request.post(`${baseUrl}/api/cash-transactions`, {
    data: {
      txDate: today.date,
      kind: 'expense',
      accountId: 'bca',
      categoryId,
      description: 'Beli lampu fiktif',
      amountSen: 123_400,
      period: month,
      idempotencyKey: 'report-e2e-narrow-reversal-expense'
    }
  });
  expect(expense.ok(), await expense.text()).toBeTruthy();
  const expenseBody = await expense.json() as { id: number };
  const expenseReversal = await context.request.post(`${baseUrl}/api/cash-transactions/${expenseBody.id}/reverse`);
  expect(expenseReversal.ok(), await expenseReversal.text()).toBeTruthy();

  const transfer = await context.request.post(`${baseUrl}/api/cash-transactions`, {
    data: {
      txDate: today.date,
      kind: 'transfer',
      accountId: 'bca',
      transferToAccountId: 'cash',
      description: 'Pindah fiktif',
      amountSen: 456_700,
      period: month,
      idempotencyKey: 'report-e2e-narrow-reversal-transfer'
    }
  });
  expect(transfer.ok(), await transfer.text()).toBeTruthy();
  const transferBody = await transfer.json() as { id: number };
  const transferReversal = await context.request.post(`${baseUrl}/api/cash-transactions/${transferBody.id}/reverse`);
  expect(transferReversal.ok(), await transferReversal.text()).toBeTruthy();

  return { month };
}


test('pengaturan kop dan logo tersimpan lalu tampil di laporan', async ({ page, context }) => {
  await authenticate(page);
  await seedReportData(context);
  const pngBytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

  await openSettingsPage(page);
  await page.locator('#ketua_rt_name').fill('Ketua Fiktif');
  await page.locator('#report_kop_line_1').fill('Rukun Tetangga Fiktif');
  await page.locator('#report_kop_line_2').fill('Perumahan Fiktif');
  await page.locator('#report_title_name').fill('Perumahan Fiktif');
  await page.getByLabel('Pilih logo kiri').setInputFiles({ name: 'logo-kiri.png', mimeType: 'image/png', buffer: pngBytes });
  await page.getByLabel('Pilih logo kanan').setInputFiles({ name: 'logo-kanan.png', mimeType: 'image/png', buffer: pngBytes });
  await expect(page.locator('.kop-preview')).toContainText('Rukun Tetangga Fiktif');
  await page.getByRole('button', { name: 'Simpan pengaturan', exact: true }).click();
  await expect(page.getByText('Pengaturan tersimpan.')).toBeVisible();

  await openReportPage(page);
  await page.locator('#report-month').fill('2026-01');
  await expect(page.getByRole('heading', { name: 'LAPORAN KAS WARGA PERUMAHAN FIKTIF' })).toBeVisible();
  await expect(page.locator('.kop')).toContainText('Rukun Tetangga Fiktif');
  await expect(page.locator('.kop-logo img')).toHaveCount(2);
  await expect(page.locator('.sign')).toContainText('Ketua Fiktif');
});

test('laporan 10 bagian menjaga privasi, menyalin ringkasan WA, dan dapat dirender sebagai PDF A4', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await authenticate(page);
  await seedReportData(context);

  await openReportPage(page);
  await expect(page.getByRole('heading', { name: 'Laporan kas bulanan', exact: true })).toBeVisible();
  await page.locator('#report-month').fill('2026-01');
  await expect(page.getByRole('heading', { name: 'LAPORAN KAS WARGA PERUMAHAN FIKTIF' })).toBeVisible();

  await page.locator('#report-place').fill('Kota Fiktif');
  await expect(page.locator('.sign-place')).toContainText('Kota Fiktif');

  for (const caption of [
    'Saldo Awal Periode',
    'Penerimaan Rekening',
    'Pengeluaran Rekening',
    'Penerimaan Cash',
    'Pengeluaran Cash',
    'Pemindahan Dana',
    'Saldo Akhir Periode',
    'Detail Pengeluaran',
    'Informasi Iuran Bulanan'
  ]) {
    await expect(page.locator('caption', { hasText: caption })).toBeVisible();
  }
  await expect(page.locator('.kop')).toContainText('Rukun Tetangga Fiktif');
  await expect(page.locator('.sign')).toContainText('Ketua Fiktif');

  const bodyText = await page.locator('body').innerText();
  expect(bodyText).not.toContain('SENTINEL_NAMA_KK_FIKTIF');
  expect(bodyText).not.toContain('0812-0000-0000');
  expect(bodyText).not.toContain('SENTINEL_NO_REKENING_FIKTIF');
  expect(bodyText).not.toContain('SENTINEL_NAMA_PEMILIK_REKENING_FIKTIF');
  expect(bodyText).toContain('Bendahara Fiktif');
  expect(bodyText).toContain('Wakil Fiktif');

  await page.getByRole('button', { name: 'Salin ringkasan WA' }).click();
  await expect(page.getByText('Ringkasan WA tersalin.')).toBeVisible();
  const clipboard = await page.evaluate(() => navigator.clipboard.readText());
  expect(clipboard).toContain('Laporan Kas Bulanan Januari 2026');
  expect(clipboard).toContain('2. Saldo awal');
  expect(clipboard).toContain('3. Penerimaan rekening');
  expect(clipboard).toContain('4. Pengeluaran rekening');
  expect(clipboard).toContain('7. Saldo akhir');
  expect(clipboard).not.toContain('SENTINEL_NAMA_KK_FIKTIF');
  expect(clipboard).not.toContain('0812-0000-0000');
  expect(clipboard).not.toContain('SENTINEL_NO_REKENING_FIKTIF');
  expect(clipboard).not.toContain('SENTINEL_NAMA_PEMILIK_REKENING_FIKTIF');

  await page.screenshot({ path: 'test-results/monthly-report-mobile.png', fullPage: true });
  await page.emulateMedia({ media: 'print' });
  const pdf = await page.pdf({ format: 'A4', printBackground: true, path: 'test-results/monthly-report-a4.pdf' });
  await page.emulateMedia({ media: 'screen' });
  expect(pdf.byteLength).toBeGreaterThan(10_000);

  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test('lembar sempit menampilkan penanda koreksi dan kolom pindah dana yang terbaca', async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await authenticate(page);
  const { month } = await seedNarrowReversalData(context);

  await openReportPage(page);
  await page.locator('#report-month').fill(month);
  await expect(page.locator('caption', { hasText: 'Saldo Awal Periode' })).toBeVisible();

  const expenseCorrection = page.getByText('Beli lampu fiktif (koreksi)', { exact: false }).first();
  await expect(expenseCorrection).toBeVisible();

  const transferCaption = page.locator('caption', { hasText: 'Pemindahan Dana' });
  const transferTable = page.locator('table.lap', { has: transferCaption });
  const reversalRow = transferTable.locator('tbody tr', { hasText: 'Pindah fiktif (koreksi)' }).first();
  await expect(reversalRow).toBeVisible();
  const descriptionWidth = await reversalRow.locator('td').nth(1).evaluate((cell) => cell.getBoundingClientRect().width);
  expect(descriptionWidth).toBeGreaterThan(90);

  await page.setViewportSize({ width: 320, height: 844 });
  const narrowDescriptionWidth = await reversalRow.locator('td').nth(1).evaluate((cell) => cell.getBoundingClientRect().width);
  expect(narrowDescriptionWidth).toBeGreaterThan(70);

  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test('state laporan diblokir tanpa angka palsu dan error dapat dicoba ulang lewat keyboard', async ({ page, context }) => {
  await authenticate(page);

  const openingBefore = await context.request.get(`${baseUrl}/api/cash-opening`);
  expect(openingBefore.ok()).toBeTruthy();
  const openingBeforeBody = await openingBefore.json() as { status: 'unconfigured' | 'confirmed'; month: string | null };

  await openReportPage(page);
  if (openingBeforeBody.status === 'unconfigured') {
    await expect(page.getByRole('heading', { name: 'Saldo awal kas belum ditetapkan' })).toBeVisible();
    await expect(page.getByText('Rp0', { exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Unduh PDF' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Salin ringkasan WA' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Unduh CSV' })).toHaveCount(0);
  }

  let openingMonth = openingBeforeBody.month;
  if (openingBeforeBody.status === 'unconfigured') {
    openingMonth = '2027-01';
    const opening = await context.request.post(`${baseUrl}/api/cash-opening/confirm`, {
      data: { month: openingMonth, balances: { bca: 1_000_000, cash: 50_000 } }
    });
    expect(opening.ok(), await opening.text()).toBeTruthy();
  }
  if (!openingMonth) {
    throw new Error('Opening fixture tidak tersedia');
  }
  const [openingYear, openingMonthNumber] = openingMonth.split('-').map(Number);
  const beforeDate = new Date(openingYear, openingMonthNumber - 2, 1);
  const beforeMonth = `${beforeDate.getFullYear()}-${String(beforeDate.getMonth() + 1).padStart(2, '0')}`;
  const openingLabel = new Intl.DateTimeFormat('id-ID', { month: 'long', year: 'numeric' }).format(new Date(openingYear, openingMonthNumber - 1, 1));

  await page.locator('#report-month').fill(beforeMonth);
  await expect(page.getByRole('heading', { name: `Pembukuan kas dimulai ${openingLabel}` })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Unduh PDF' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Salin ringkasan WA' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Unduh CSV' })).toHaveCount(0);

  await context.route('**/api/reports/monthly**', async (route) => {
    await route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'Kegagalan laporan fiktif' })
    });
  });
  await page.locator('#report-month').fill(openingMonth);
  await expect(page.getByRole('heading', { name: 'Laporan tidak dapat dimuat' })).toBeVisible();
  await expect(page.getByText('Kegagalan laporan fiktif')).toBeVisible();

  await context.unroute('**/api/reports/monthly**');
  const retry = page.getByRole('button', { name: 'Coba lagi' });
  await retry.focus();
  await expect(retry).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('caption', { hasText: 'Saldo Awal Periode' })).toBeVisible();

  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
