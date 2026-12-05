import { describe, expect, it } from 'vitest';
import type { ReminderRow } from './api';
import {
  allArrearsFrozen,
  arrearsMonthLabels,
  arrearsOnlyAmountSen,
  formatMonthShort,
  formatReminderDate,
  importReminderNotice,
  logReminderThenOpen,
  reminderAgeDays,
  reminderWarningText,
  splitReminderRows,
  type ReminderTab
} from './arrears-page';

describe('arrears page helpers', () => {
  it('mengelompokkan blok tunggakan lama tanpa mengarang bulan kalender aslinya', () => {
    expect(arrearsMonthLabels([
      { month: '2026-07', amount_sen: 20_000_000, is_opening_arrears: true, frozen: false },
      { month: '2026-08', amount_sen: 20_000_000, is_opening_arrears: true, frozen: false },
      { month: '2026-10', amount_sen: 20_000_000, is_opening_arrears: false, frozen: false }
    ])).toEqual([
      { text: 'Tunggakan lama (2 bulan)', frozen: false },
      { text: 'Okt 2026', frozen: false }
    ]);
  });

  it('memformat bulan reguler secara ringkas dalam Bahasa Indonesia', () => {
    expect(formatMonthShort('2026-12')).toBe('Des 2026');
  });

  it('mempertahankan tanda frozen pada tiap bulan agar rumah yang kembali dihuni dapat memakai campuran', () => {
    expect(arrearsMonthLabels([
      { month: '2026-10', amount_sen: 20_000_000, is_opening_arrears: false, frozen: true },
      { month: '2027-06', amount_sen: 20_000_000, is_opening_arrears: false, frozen: false }
    ])).toEqual([
      { text: 'Okt 2026', frozen: true },
      { text: 'Jun 2027', frozen: false }
    ]);
  });

  it('mendeteksi bila seluruh tunggakan beku', () => {
    expect(allArrearsFrozen([
      { month: '2026-10', amount_sen: 20_000_000, is_opening_arrears: false, frozen: true }
    ])).toBe(true);
    expect(allArrearsFrozen([
      { month: '2026-10', amount_sen: 20_000_000, is_opening_arrears: false, frozen: true },
      { month: '2027-06', amount_sen: 20_000_000, is_opening_arrears: false, frozen: false }
    ])).toBe(false);
  });
});

function reminderRow(overrides: Partial<ReminderRow> = {}): ReminderRow {
  return {
    household_id: 1,
    household_label: '6A',
    head_name: 'Kepala Fiktif 6A',
    wa_phone: '081200000006',
    unique_code: 61,
    arrears: [{ month: '2026-11', amount_sen: 20_000_000, is_opening_arrears: false }],
    running: { month: '2026-12', amount_sen: 20_000_000 },
    total_amount_sen: 40_000_000,
    transfer_amount_sen: 40_006_100,
    message: 'Pesan fiktif',
    wa_url: 'https://wa.me/6281200000006?text=Pesan%20fiktif',
    last_reminded_at: null,
    warned_recently: false,
    ...overrides
  };
}

function fakeTab(events: string[]): ReminderTab {
  const location = {
    value: '',
    get href() {
      return this.value;
    },
    set href(next: string) {
      this.value = next;
      events.push(`url:${next}`);
    }
  };
  return {
    location,
    opener: {},
    focus: () => events.push('focus')
  };
}

describe('banner pengingat impor mutasi', () => {
  const settings = { billing_open_day: 25, due_day: 5, book_cutoff_day: 24 };

  it('menampilkan alasan belum pernah impor beserta status impor terakhir', () => {
    const notice = importReminderNotice(null, '2026-11-04', settings);

    expect(notice).toMatchObject({
      reasons: ['missing-or-stale', 'cycle-open'],
      lastImportText: 'Belum pernah ada impor mutasi.'
    });
    expect(notice?.message).toContain('belum pernah dilakukan atau sudah lebih dari 31 hari');
    expect(notice?.message).toContain('sejak tanggal buka tagihan');
  });

  it('memakai batas lebih tua dari 31 hari, bukan tepat 31 hari', () => {
    const exactly31Days = importReminderNotice('2026-10-24T12:00:00', '2026-11-24', settings);
    const olderThan31Days = importReminderNotice('2026-10-23T12:00:00', '2026-11-24', settings);

    expect(exactly31Days).not.toBeNull();
    expect(exactly31Days?.reasons).not.toContain('missing-or-stale');
    expect(olderThan31Days?.reasons).toContain('missing-or-stale');
  });

  it('memperlakukan impor sebelum billing_open_day sebagai kedaluwarsa tepat saat siklus baru dibuka', () => {
    const beforeOpen = importReminderNotice('2026-11-24T12:00:00', '2026-11-24', settings);
    const onOpen = importReminderNotice('2026-11-24T12:00:00', '2026-11-25', settings);

    expect(beforeOpen).toBeNull();
    expect(onOpen).toMatchObject({
      reasons: ['cycle-open'],
      lastImportText: 'Impor terakhir: 24 Nov 2026.'
    });
  });

  it('meminta impor setelah due_day mulai due_day+1, bukan pada hari jatuh tempo', () => {
    const beforeDueImport = '2026-11-26T12:00:00';

    expect(importReminderNotice(beforeDueImport, '2026-12-05', settings)).toBeNull();
    expect(importReminderNotice(beforeDueImport, '2026-12-06', settings)?.reasons).toEqual(['after-due']);
    expect(importReminderNotice('2026-12-06T00:00:00', '2026-12-06', settings)).toBeNull();
  });

  it('menghitung awal siklus lintas bulan dan tahun dari billedMonth aktif', () => {
    expect(importReminderNotice('2026-12-24T12:00:00', '2027-01-01', settings)?.reasons).toEqual(['cycle-open']);
    expect(importReminderNotice('2026-12-25T00:00:00', '2027-01-01', settings)).toBeNull();
    expect(importReminderNotice('2026-12-25T12:00:00', '2027-01-06', settings)?.reasons).toEqual(['after-due']);
    expect(importReminderNotice('2027-01-06T00:00:00', '2027-01-06', settings)).toBeNull();
  });

  it('tidak menampilkan banner bila impor baru saja dilakukan', () => {
    expect(importReminderNotice('2027-01-06T09:30:00', '2027-01-06', settings)).toBeNull();
  });
});

describe('pengingat WA di halaman tunggakan', () => {
  it('memisahkan rumah menunggak dari daftar tagihan berjalan belum lunas', () => {
    const withArrears = reminderRow();
    const runningOnly = reminderRow({ household_id: 2, arrears: [], running: { month: '2026-12', amount_sen: 20_000_000 } });
    const done = reminderRow({ household_id: 3, arrears: [], running: null });

    expect(splitReminderRows([withArrears, runningOnly, done])).toEqual({
      withArrears: [withArrears],
      runningOnly: [runningOnly]
    });
  });

  it('menghitung total tunggakan tanpa mencampur tagihan berjalan', () => {
    expect(arrearsOnlyAmountSen(reminderRow())).toBe(20_000_000);
  });

  it('memformat riwayat dan umur peringatan terakhir', () => {
    expect(formatReminderDate('2026-12-08T12:00:00')).toBe('8 Des 2026');
    expect(reminderAgeDays('2026-12-06T12:00:00Z', new Date('2026-12-08T13:00:00Z'))).toBe(2);
    expect(reminderWarningText(reminderRow({
      warned_recently: true,
      last_reminded_at: '2026-12-06T12:00:00Z'
    }), new Date('2026-12-08T13:00:00Z'))).toBe('Sudah diingatkan 2 hari lalu');
  });

  it('memperingatkan lebih dulu, mereservasi tab kosong sinkron, mencatat log, baru mengisi URL WA', async () => {
    const events: string[] = [];
    const tab = fakeTab(events);
    const row = reminderRow({
      warned_recently: true,
      last_reminded_at: '2026-12-06T12:00:00Z'
    });

    const result = await logReminderThenOpen(row, {
      confirmWarning: (message) => {
        events.push(`confirm:${message}`);
        return true;
      },
      openBlank: () => {
        events.push('blank');
        return tab;
      },
      openUrl: () => {
        events.push('open-url-fallback');
        return null;
      },
      logReminder: async () => {
        events.push('log');
        return '2026-12-08T13:00:00.000Z';
      },
      now: () => new Date('2026-12-08T13:00:00Z')
    });

    expect(result).toEqual({
      status: 'opened',
      logFailed: false,
      loggedAt: '2026-12-08T13:00:00.000Z',
      popupUncertain: false
    });
    expect(events[0]).toBe('confirm:Kavling 6A sudah diingatkan 2 hari lalu. Buka WhatsApp lagi?');
    expect(events.indexOf('blank')).toBeGreaterThan(0);
    expect(events.indexOf('log')).toBeGreaterThan(events.indexOf('blank'));
    expect(events.indexOf(`url:${row.wa_url}`)).toBeGreaterThan(events.indexOf('log'));
    expect(events).not.toContain('open-url-fallback');
  });

  it('membatalkan tanpa log atau tab baru bila pengguna menolak peringatan', async () => {
    const events: string[] = [];
    const result = await logReminderThenOpen(reminderRow({
      warned_recently: true,
      last_reminded_at: '2026-12-06T12:00:00Z'
    }), {
      confirmWarning: () => {
        events.push('confirm');
        return false;
      },
      openBlank: () => {
        events.push('blank');
        return null;
      },
      openUrl: () => {
        events.push('open-url');
        return null;
      },
      logReminder: async () => {
        events.push('log');
        return '2026-12-08T13:00:00.000Z';
      },
      now: () => new Date('2026-12-08T13:00:00Z')
    });

    expect(result.status).toBe('cancelled');
    expect(events).toEqual(['confirm']);
  });

  it('tetap membuka WA dengan catatan bila penyimpanan log gagal', async () => {
    const events: string[] = [];
    const tab = fakeTab(events);
    const row = reminderRow();

    const result = await logReminderThenOpen(row, {
      confirmWarning: () => true,
      openBlank: () => {
        events.push('blank');
        return tab;
      },
      openUrl: () => null,
      logReminder: async () => {
        events.push('log');
        throw new Error('server fiktif gagal');
      }
    });

    expect(result).toMatchObject({ status: 'opened', logFailed: true, loggedAt: null });
    expect(events.indexOf(`url:${row.wa_url}`)).toBeGreaterThan(events.indexOf('log'));
  });

  it('menilai fallback null sebagai tidak pasti saat noopener sebenarnya membuka popup', async () => {
    const events: string[] = [];
    const row = reminderRow();

    const result = await logReminderThenOpen(row, {
      confirmWarning: () => true,
      openBlank: () => {
        events.push('blank-null');
        return null;
      },
      openUrl: (url) => {
        events.push(`fallback:${url}`);
        events.push('popup-actually-opened');
        return null;
      },
      logReminder: async () => {
        events.push('log');
        return '2026-12-08T13:00:00.000Z';
      }
    });

    expect(result).toEqual({
      status: 'uncertain',
      logFailed: false,
      loggedAt: '2026-12-08T13:00:00.000Z',
      popupUncertain: true
    });
    expect(events.indexOf('log')).toBeGreaterThan(events.indexOf('blank-null'));
    expect(events.indexOf(`fallback:${row.wa_url}`)).toBeGreaterThan(events.indexOf('log'));
    expect(events.indexOf('popup-actually-opened')).toBeGreaterThan(events.indexOf(`fallback:${row.wa_url}`));
  });

  it('menilai fallback null sebagai tidak pasti saat popup benar-benar tidak terbuka', async () => {
    const events: string[] = [];
    const row = reminderRow();

    const result = await logReminderThenOpen(row, {
      confirmWarning: () => true,
      openBlank: () => {
        events.push('blank-null');
        return null;
      },
      openUrl: (url) => {
        events.push(`fallback:${url}`);
        return null;
      },
      logReminder: async () => {
        events.push('log');
        return '2026-12-08T13:00:00.000Z';
      }
    });

    expect(result).toEqual({
      status: 'uncertain',
      logFailed: false,
      loggedAt: '2026-12-08T13:00:00.000Z',
      popupUncertain: true
    });
    expect(events).toEqual(['blank-null', 'log', `fallback:${row.wa_url}`]);
  });

  it('tidak melakukan apa pun untuk rumah tanpa WA', async () => {
    const events: string[] = [];
    const result = await logReminderThenOpen(reminderRow({ wa_url: null, wa_phone: null }), {
      confirmWarning: () => true,
      openBlank: () => {
        events.push('blank');
        return null;
      },
      openUrl: () => {
        events.push('open-url');
        return null;
      },
      logReminder: async () => {
        events.push('log');
        return '';
      }
    });

    expect(result.status).toBe('no-wa');
    expect(events).toEqual([]);
  });
});
