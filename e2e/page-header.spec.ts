import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';

const baseUrl = 'http://127.0.0.1:4177';
const rtCredentials = { username: 'e2e.rt', passphrase: 'passphrase-e2e-rt-fiktif' };

const pages = {
  bendahara: [
    ['Ringkasan', 'Iuran dan tunggakan'],
    ['Rumah', 'Data kavling dan status penghunian'],
    ['Pembayaran', 'Tandai lunas manual dengan pratinjau bulan'],
    ['Kas', 'Transaksi kas dua akun'],
    ['Laporan', 'Laporan kas bulanan'],
    ['Tunggakan', 'Siapa yang perlu diingatkan lebih dulu?'],
    ['Pengaturan', 'Aturan buku kas RT'],
    ['Impor', 'Impor mutasi KlikBCA dengan filter privasi'],
    ['Akun saya', 'Keamanan akun']
  ],
  rt: [
    ['Ringkasan', 'Iuran dan tunggakan'],
    ['Rumah', 'Data kavling dan status penghunian'],
    ['Pembayaran', 'Tandai lunas manual dengan pratinjau bulan'],
    ['Kas', 'Transaksi kas dua akun'],
    ['Laporan', 'Laporan kas bulanan'],
    ['Tunggakan', 'Siapa yang perlu diingatkan lebih dulu?'],
    ['Pengaturan', 'Aturan buku kas RT'],
    ['Akun saya', 'Keamanan akun']
  ]
} as const;

type PageLabel = typeof pages.bendahara[number][0];

type TextStyle = {
  fontSize: string;
  fontWeight: string;
  color: string;
  lineHeight: string;
  letterSpacing: string;
  textTransform: string;
};

type HeaderMeasurement = {
  tagName: string;
  h1Count: number;
  canvasLeft: number;
  headerLeft: number;
  eyebrowLeft: number;
  titleLeft: number;
  descriptionLeft: number | null;
  firstContentLeft: number;
  contentGap: number;
  eyebrow: TextStyle;
  title: TextStyle;
  description: TextStyle | null;
  reportHeaderInsideControls: boolean;
  horizontalOverflow: number;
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

async function openAppPage(page: Page, label: PageLabel, heading: string) {
  const sideNav = page.locator('.side-nav');
  if (await sideNav.isVisible()) {
    await sideNav.getByRole('button', { name: label, exact: true }).click();
  } else {
    const bottomNav = page.locator('.bottom-nav');
    const direct = bottomNav.getByRole('button', { name: label, exact: true });
    if (await direct.count() > 0) {
      await direct.click();
    } else {
      await bottomNav.getByRole('button', { name: 'Lainnya', exact: true }).click();
      await page.getByRole('dialog', { name: 'Menu lainnya' }).getByRole('button', { name: label, exact: true }).click();
    }
  }
  await expect(page.locator('.page-heading h1'), `halaman ${label} harus punya h1 ${heading}`).toHaveText(heading);
  await settleLayout(page);
}

async function measureHeader(page: Page): Promise<HeaderMeasurement> {
  return page.evaluate(() => {
    function textStyle(element: Element): TextStyle {
      const style = getComputedStyle(element);
      return {
        fontSize: style.fontSize,
        fontWeight: style.fontWeight,
        color: style.color,
        lineHeight: style.lineHeight,
        letterSpacing: style.letterSpacing,
        textTransform: style.textTransform
      };
    }

    function visible(element: Element): boolean {
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none';
    }

    const canvas = document.querySelector('.page-canvas');
    const header = document.querySelector('.page-heading');
    const eyebrow = header?.querySelector('.eyebrow');
    const title = header?.querySelector('h1');
    if (!canvas || !header || !eyebrow || !title) {
      throw new Error('Header halaman tidak lengkap.');
    }
    const description = Array.from(header.querySelectorAll('p')).find((element) => element !== eyebrow) ?? null;
    let firstContent = header.nextElementSibling;
    while (firstContent && !visible(firstContent)) {
      firstContent = firstContent.nextElementSibling;
    }
    if (!firstContent) {
      throw new Error('Konten pertama setelah header tidak ditemukan.');
    }

    const canvasRect = canvas.getBoundingClientRect();
    const headerRect = header.getBoundingClientRect();
    const firstContentRect = firstContent.getBoundingClientRect();
    return {
      tagName: header.tagName,
      h1Count: document.querySelectorAll('.page-canvas h1').length,
      canvasLeft: canvasRect.left,
      headerLeft: headerRect.left,
      eyebrowLeft: eyebrow.getBoundingClientRect().left,
      titleLeft: title.getBoundingClientRect().left,
      descriptionLeft: description?.getBoundingClientRect().left ?? null,
      firstContentLeft: firstContentRect.left,
      contentGap: firstContentRect.top - headerRect.bottom,
      eyebrow: textStyle(eyebrow),
      title: textStyle(title),
      description: description ? textStyle(description) : null,
      reportHeaderInsideControls: header.closest('.report-controls') !== null,
      horizontalOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth
    };
  });
}

function contrastRatio(foreground: [number, number, number], background: [number, number, number]) {
  const channel = (value: number) => {
    const srgb = value / 255;
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  };
  const luminance = (color: [number, number, number]) => 0.2126 * channel(color[0]) + 0.7152 * channel(color[1]) + 0.0722 * channel(color[2]);
  const lighter = Math.max(luminance(foreground), luminance(background));
  const darker = Math.min(luminance(foreground), luminance(background));
  return (lighter + 0.05) / (darker + 0.05);
}

function expectSameTextStyle(actual: TextStyle, expected: TextStyle, context: string) {
  expect(actual, `${context}: gaya teks harus sama`).toEqual(expected);
}

async function expectPageHeader(page: Page, label: string, width: number, baseline?: {
  eyebrow: TextStyle;
  title: TextStyle;
  description: TextStyle | null;
}) {
  const measurement = await measureHeader(page);
  const context = `${label} @ ${width}px`;
  expect(measurement.tagName, `${context}: .page-heading harus berupa header`).toBe('HEADER');
  expect(measurement.h1Count, `${context}: halaman harus punya tepat satu h1`).toBe(1);
  expect(measurement.reportHeaderInsideControls, `${context}: header laporan tidak boleh berada di panel kontrol`).toBe(false);

  for (const [name, left] of [
    ['header', measurement.headerLeft],
    ['eyebrow', measurement.eyebrowLeft],
    ['h1', measurement.titleLeft],
    ['konten pertama', measurement.firstContentLeft]
  ] as const) {
    expect(Math.abs(left - measurement.canvasLeft), `${context}: tepi kiri ${name} harus sama dengan canvas`).toBeLessThanOrEqual(1);
  }
  if (measurement.descriptionLeft !== null) {
    expect(Math.abs(measurement.descriptionLeft - measurement.canvasLeft), `${context}: tepi kiri deskripsi harus sama dengan canvas`).toBeLessThanOrEqual(1);
  }
  expect(Math.abs(measurement.contentGap - 16), `${context}: jarak header ke konten pertama ${measurement.contentGap}px, target 16px`).toBeLessThanOrEqual(1);
  expect(measurement.horizontalOverflow, `${context}: tidak boleh ada scroll horizontal`).toBeLessThanOrEqual(0);

  expect(measurement.eyebrow.fontSize, `${context}: ukuran eyebrow`).toBe('12.8px');
  expect(measurement.eyebrow.fontWeight, `${context}: berat eyebrow`).toBe('450');
  expect(measurement.eyebrow.color, `${context}: warna eyebrow`).toBe('rgb(63, 75, 91)');
  expect(measurement.eyebrow.textTransform, `${context}: transform eyebrow`).toBe('none');
  expect(measurement.title.fontWeight, `${context}: berat h1`).toBe('600');
  expect(measurement.title.fontSize, `${context}: ukuran h1`).toBe(width === 390 ? '23.2px' : '26.4px');
  if (measurement.description) {
    expect(measurement.description.fontSize, `${context}: ukuran deskripsi`).toBe('14px');
    expect(measurement.description.lineHeight, `${context}: line-height deskripsi`).toBe('21px');
    expect(measurement.description.color, `${context}: warna deskripsi`).toBe('rgb(63, 75, 91)');
  }

  const ratio = contrastRatio([63, 75, 91], [140, 203, 243]);
  expect(ratio, 'kontras --secondary-on-bg terhadap blob tergelap harus memenuhi AA').toBeGreaterThanOrEqual(4.5);

  if (baseline) {
    expectSameTextStyle(measurement.eyebrow, baseline.eyebrow, `${context}: eyebrow`);
    expectSameTextStyle(measurement.title, baseline.title, `${context}: h1`);
    if (baseline.description && measurement.description) {
      expectSameTextStyle(measurement.description, baseline.description, `${context}: deskripsi`);
    }
  }

  return {
    eyebrow: measurement.eyebrow,
    title: measurement.title,
    description: measurement.description
  };
}

async function measureRolePages(page: Page, role: keyof typeof pages) {
  for (const width of [390, 1024, 1440]) {
    await page.setViewportSize({ width, height: 850 });
    await settleLayout(page);
    let baseline: {
      eyebrow: TextStyle;
      title: TextStyle;
      description: TextStyle | null;
    } | undefined;
    for (const [label, heading] of pages[role]) {
      await openAppPage(page, label, heading);
      const current = await expectPageHeader(page, label, width, baseline);
      baseline ??= current;
    }
  }
}

async function openRtSession(browser: Browser) {
  const rtContext = await browser.newContext({ viewport: { width: 1024, height: 850 } });
  const login = await rtContext.request.post(`${baseUrl}/api/auth/login`, { data: rtCredentials });
  expect(login.status(), await login.text()).toBe(200);
  const rtPage = await rtContext.newPage();
  await rtPage.goto('/');
  await expect(rtPage.locator('.page-heading h1')).toHaveText('Iuran dan tunggakan');
  return { rtContext, rtPage };
}

test('header halaman seragam gaya, posisi, dan jaraknya untuk bendahara dan RT', async ({ page, context, browser }) => {
  await ensureRtUser(context);
  await page.setViewportSize({ width: 1024, height: 850 });
  await page.goto('/');
  await expect(page.locator('.page-heading h1')).toHaveText('Iuran dan tunggakan');

  await measureRolePages(page, 'bendahara');

  const { rtContext, rtPage } = await openRtSession(browser);
  try {
    await measureRolePages(rtPage, 'rt');
  } finally {
    await rtContext.close();
  }
});

test('header halaman tidak menimbulkan scroll horizontal di 320px dan zoom teks 200%', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto('/');
  await expect(page.locator('.page-heading h1')).toHaveText('Iuran dan tunggakan');

  for (const [label, heading] of pages.bendahara) {
    await openAppPage(page, label, heading);
    let measurement = await measureHeader(page);
    expect(measurement.horizontalOverflow, `${label} @320px sebelum zoom`).toBeLessThanOrEqual(0);

    await page.evaluate(() => {
      document.documentElement.style.fontSize = '32px';
    });
    await settleLayout(page);
    measurement = await measureHeader(page);
    expect(measurement.horizontalOverflow, `${label} @320px dengan zoom teks 200%`).toBeLessThanOrEqual(0);
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '';
    });
  }
});
