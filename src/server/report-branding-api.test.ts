import { describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { createDatabase } from './db/index.js';
import { users } from './db/schema.js';

const passphrase = 'passphrase-rt-1';
const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
const webp = new Uint8Array([0x52, 0x49, 0x46, 0x46, 10, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 1, 2]);
const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>');

function makeApp() {
  const database = createDatabase(':memory:');
  return { app: createApp({ db: database.db, now: () => new Date('2026-01-24T10:00:00+07:00') }), ...database };
}

function cookieFrom(response: Response): string {
  return (response.headers.get('set-cookie') ?? '').split(';')[0];
}

async function setup(app: ReturnType<typeof createApp>) {
  const response = await app.request('/api/auth/setup', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ passphrase })
  });
  expect(response.status).toBe(200);
  return cookieFrom(response);
}

function logoForm(bytes: Uint8Array, filename: string, type: string) {
  const form = new FormData();
  form.set('logo', new File([bytes.slice().buffer], filename, { type }));
  return form;
}

async function putLogo(app: ReturnType<typeof createApp>, cookie: string, side: 'left' | 'right', bytes = png, type = 'image/png') {
  return app.request(`/api/settings/report-logo/${side}`, {
    method: 'PUT',
    headers: { cookie },
    body: logoForm(bytes, `logo-${side}`, type)
  });
}

async function insertUserWithLogin(db: ReturnType<typeof createDatabase>['db'], app: ReturnType<typeof createApp>, username: string, role: 'rt' | 'viewer') {
  const owner = db.select().from(users).get();
  if (!owner) throw new Error('user fixture belum ada');
  db.insert(users).values({
    username,
    passphraseHash: owner.passphraseHash,
    displayName: `${username} fiktif`,
    role,
    isActive: true,
    authVersion: 1,
    createdAt: '2026-01-01T00:00:00.000Z'
  }).run();
  const login = await app.request('/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username, passphrase })
  });
  expect(login.status).toBe(200);
  return cookieFrom(login);
}

async function confirmOpening(app: ReturnType<typeof createApp>, cookie: string) {
  const response = await app.request('/api/cash-opening/confirm', {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ month: '2026-01', balances: { bca: 1_000_000_000, cash: 5_000_000 } })
  });
  expect(response.status).toBe(201);
}

describe('pengaturan branding laporan', () => {
  it('menerima key teks baru dan menegakkan batas panjangnya', async () => {
    const { app, close } = makeApp();
    const cookie = await setup(app);

    const save = await app.request('/api/settings', {
      method: 'PUT',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({
        ketua_rt_name: 'Ketua Fiktif',
        report_kop_line_1: 'Rukun Tetangga 03',
        report_kop_line_2: 'Perumahan Fiktif',
        report_kop_line_3: 'Kecamatan Contoh',
        report_kop_line_4: 'Kabupaten Uji',
        report_title_name: 'Perumahan Fiktif'
      })
    });
    expect(save.status).toBe(200);
    expect(await save.json()).toMatchObject({
      ketua_rt_name: 'Ketua Fiktif',
      report_kop_line_1: 'Rukun Tetangga 03',
      report_kop_line_4: 'Kabupaten Uji',
      report_title_name: 'Perumahan Fiktif'
    });

    const tooLong = await app.request('/api/settings', {
      method: 'PUT',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ report_kop_line_1: 'x'.repeat(61) })
    });
    expect(tooLong.status).toBe(400);
    expect(await tooLong.json()).toEqual({ error: 'report_kop_line_1 maksimal 60 karakter.' });

    const unknown = await app.request('/api/settings', {
      method: 'PUT',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ report_kop_line_5: 'tidak ada' })
    });
    expect(unknown.status).toBe(400);
    close();
  });

  it('menyimpan logo PNG/JPEG/WebP valid, menolak SVG, MIME tidak cocok, magic bytes salah, dan file besar', async () => {
    const { app, close } = makeApp();
    const cookie = await setup(app);

    for (const [side, bytes, type] of [
      ['left', png, 'image/png'],
      ['right', jpeg, 'image/jpeg']
    ] as const) {
      const upload = await putLogo(app, cookie, side, bytes, type);
      expect(upload.status).toBe(200);
      expect(await upload.json()).toMatchObject({ ok: true, side, mime: type });
    }
    const replaceWithWebp = await putLogo(app, cookie, 'right', webp, 'image/webp');
    expect(replaceWithWebp.status).toBe(200);

    const getLeft = await app.request('/api/settings/report-logo/left', { headers: { cookie } });
    expect(getLeft.status).toBe(200);
    expect(getLeft.headers.get('content-type')).toBe('image/png');
    expect(getLeft.headers.get('x-content-type-options')).toBe('nosniff');
    expect(getLeft.headers.get('cache-control')).toContain('no-store');
    expect(new Uint8Array(await getLeft.arrayBuffer())).toEqual(png);

    const svgUpload = await putLogo(app, cookie, 'left', svg, 'image/svg+xml');
    expect(svgUpload.status).toBe(400);
    const wrongMagic = await putLogo(app, cookie, 'left', new Uint8Array([1, 2, 3, 4]), 'image/png');
    expect(wrongMagic.status).toBe(400);
    const mismatchedMime = await putLogo(app, cookie, 'left', png, 'image/jpeg');
    expect(mismatchedMime.status).toBe(400);
    const oversized = new Uint8Array(1024 * 1024 + 1);
    oversized.set(png);
    const tooLarge = await putLogo(app, cookie, 'left', oversized, 'image/png');
    expect(tooLarge.status).toBe(413);

    const removed = await app.request('/api/settings/report-logo/right', { method: 'DELETE', headers: { cookie } });
    expect(removed.status).toBe(200);
    const missing = await app.request('/api/settings/report-logo/right', { headers: { cookie } });
    expect(missing.status).toBe(404);
    const removeAgain = await app.request('/api/settings/report-logo/right', { method: 'DELETE', headers: { cookie } });
    expect(removeAgain.status).toBe(200);
    close();
  });

  it('membuka GET logo untuk viewer tetapi menolak PUT/DELETE dari rt dan viewer', async () => {
    const { app, db, close } = makeApp();
    const cookie = await setup(app);
    expect((await putLogo(app, cookie, 'left')).status).toBe(200);
    const rtCookie = await insertUserWithLogin(db, app, 'rt1', 'rt');
    const viewerCookie = await insertUserWithLogin(db, app, 'viewer1', 'viewer');

    for (const roleCookie of [rtCookie, viewerCookie]) {
      const get = await app.request('/api/settings/report-logo/left', { headers: { cookie: roleCookie } });
      expect(get.status).toBe(200);
      const put = await putLogo(app, roleCookie, 'left');
      expect(put.status).toBe(403);
      const del = await app.request('/api/settings/report-logo/left', { method: 'DELETE', headers: { cookie: roleCookie } });
      expect(del.status).toBe(403);
    }
    close();
  });

  it('memasukkan branding dan chairmanName ke laporan, dengan chairman tersembunyi untuk viewer', async () => {
    const { app, db, close } = makeApp();
    const cookie = await setup(app);
    const save = await app.request('/api/settings', {
      method: 'PUT',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({
        ketua_rt_name: 'SENTINEL_KETUA_FIKTIF',
        report_kop_line_1: '  Rukun Tetangga Fiktif  ',
        report_kop_line_2: '',
        report_kop_line_3: 'Perumahan Fiktif',
        report_kop_line_4: '   ',
        report_title_name: 'Perumahan Fiktif'
      })
    });
    expect(save.status).toBe(200);
    expect((await putLogo(app, cookie, 'left')).status).toBe(200);
    await confirmOpening(app, cookie);

    const response = await app.request('/api/reports/monthly?month=2026-01', { headers: { cookie } });
    expect(response.status).toBe(200);
    const report = await response.json();
    expect(report.branding).toEqual({
      kopLines: ['Rukun Tetangga Fiktif', 'Perumahan Fiktif'],
      titleName: 'Perumahan Fiktif',
      hasLogoLeft: true,
      hasLogoRight: false
    });
    expect(report.signature).toMatchObject({ chairmanName: 'SENTINEL_KETUA_FIKTIF' });

    const viewerCookie = await insertUserWithLogin(db, app, 'viewer1', 'viewer');
    const viewerResponse = await app.request('/api/reports/monthly?month=2026-01', { headers: { cookie: viewerCookie } });
    expect(viewerResponse.status).toBe(200);
    const viewerReport = await viewerResponse.json();
    expect(viewerReport.branding).toEqual(report.branding);
    expect(JSON.stringify(viewerReport)).not.toContain('SENTINEL_KETUA_FIKTIF');
    expect(JSON.stringify(viewerReport)).not.toContain('chairmanName');
    close();
  });
});
