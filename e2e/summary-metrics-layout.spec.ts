import { expect, test, type BrowserContext, type Page } from '@playwright/test';

const baseUrl = 'http://127.0.0.1:4177';

async function authenticate(page: Page) {
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Keluar', exact: true })).toBeVisible();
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

async function seedMetricTransactions(context: BrowserContext) {
  const today = todayString();
  const period = currentBookMonth(today);
  const income = await context.request.post(`${baseUrl}/api/cash-transactions`, {
    data: {
      txDate: today,
      kind: 'other_income',
      accountId: 'bca',
      description: 'pemasukan besar fiktif e2e',
      amountSen: 100_000_000_000,
      period,
      idempotencyKey: `e2e-metrics-income-${today}`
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
      idempotencyKey: `e2e-metrics-expense-${today}`
    }
  });
  expect([200, 201], await expense.text()).toContain(expense.status());
}

type CellBox = { left: number; right: number; top: number; bottom: number; scrollW: number; clientW: number; textRight: number };

test('metrik saldo dan saldo akun tidak overlap atau terpotong di semua breakpoint', async ({ page, context }) => {
  await ensureCashOpening(context);
  await seedMetricTransactions(context);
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

  const viewports = [320, 390, 768, 1024, 1152, 1280, 1440];
  for (const width of viewports) {
    await page.setViewportSize({ width, height: 800 });
    await page.waitForTimeout(150);

    const cells = (await page.evaluate(() => {
      const box = (el: Element): CellBox => {
        const rect = el.getBoundingClientRect();
        const strong = el.querySelector('strong');
        const textRight = strong ? strong.getBoundingClientRect().right : rect.right;
        return {
          left: rect.left,
          right: rect.right,
          top: rect.top,
          bottom: rect.bottom,
          scrollW: el.scrollWidth,
          clientW: el.clientWidth,
          textRight
        };
      };
      const metricCells = Array.from(document.querySelectorAll('.summary-cash-metrics > div')).map(box);
      const accountCells = Array.from(document.querySelectorAll('.summary-accounts-table tbody td'))
        .filter((el) => el.getBoundingClientRect().width > 0)
        .map(box);
      return { metricCells, accountCells };
    })) as { metricCells: CellBox[]; accountCells: CellBox[] };

    for (const cell of cells.metricCells) {
      expect(cell.textRight, `metrik terpotong/overflow di ${width}px: ${JSON.stringify(cell)}`).toBeLessThanOrEqual(cell.right + 1);
    }
    for (const cell of cells.accountCells) {
      expect(cell.textRight, `saldo akun overflow di ${width}px: ${JSON.stringify(cell)}`).toBeLessThanOrEqual(cell.right + 1);
      expect(cell.scrollW, `saldo akun terpotong di ${width}px: ${JSON.stringify(cell)}`).toBeLessThanOrEqual(cell.clientW + 1);
    }

    const rows = new Map<number, CellBox[]>();
    for (const cell of cells.metricCells) {
      const key = Math.round(cell.top);
      rows.set(key, [...(rows.get(key) ?? []), cell]);
    }
    for (const [top, row] of rows) {
      const sorted = row.sort((a, b) => a.left - b.left);
      for (let i = 0; i + 1 < sorted.length; i += 1) {
        expect(
          sorted[i].textRight,
          `nominal metrik menumpuk kolom tetangga di ${width}px (baris ${top})`
        ).toBeLessThanOrEqual(sorted[i + 1].left + 1);
      }
    }

    await page.screenshot({ path: `test-results/metrics-${width}.png`, fullPage: true });
  }
});
