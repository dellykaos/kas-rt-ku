import { describe, expect, it } from 'vitest';
import { normalizeWaPhone, receiptMessage, reminderMessage, waUrl } from './wa-reminder.js';

const template = [
  "Assalamu'alaikum Bapak/Ibu {nama} (kavling {kavling}),",
  '',
  '{rincian}',
  '',
  'Total tagihan {total}. Mohon transfer {nominal_transfer} ke rekening BCA {rekening} a.n. {atas_nama} sebelum {jatuh_tempo}.'
].join('\n');

describe('normalizeWaPhone', () => {
  it('menormalkan nomor lokal dan internasional serta menolak nomor terlalu pendek', () => {
    expect(normalizeWaPhone('0812-3456 7890')).toBe('6281234567890');
    expect(normalizeWaPhone('+62 812-3456-7890')).toBe('6281234567890');
    expect(normalizeWaPhone('+1 202 555 0199')).toBe('12025550199');
    expect(normalizeWaPhone('0812')).toBeNull();
    expect(normalizeWaPhone(null)).toBeNull();
    expect(normalizeWaPhone('---')).toBeNull();
  });
});

describe('waUrl', () => {
  it('membuat URL wa.me dengan pesan terenkode dan null untuk nomor tidak valid', () => {
    expect(waUrl('0812-3456 7890', 'halo\nkavling 6A')).toBe('https://wa.me/6281234567890?text=halo%0Akavling%206A');
    expect(waUrl(null, 'halo')).toBeNull();
  });
});

describe('reminderMessage', () => {
  const input = {
    headName: 'Kepala Fiktif 6A',
    label: '6A',
    arrears: [
      { month: '2026-10', amountSen: 20_000_000 },
      { month: '2026-11', amountSen: 20_000_000 }
    ],
    running: { month: '2026-12', amountSen: 20_000_000 },
    dueDate: '2026-12-05',
    bcaAccountNo: '1234567890',
    bcaAccountName: 'Bendahara Fiktif',
    uniqueCode: 61,
    template
  };

  it('memisahkan tunggakan dan tagihan berjalan lalu menghitung nominal unik', () => {
    const message = reminderMessage(input);

    expect(message).toContain('Kepala Fiktif 6A');
    expect(message).toContain('kavling 6A');
    expect(message).toContain('Tunggakan:');
    expect(message).toContain('- iuran Oktober 2026 sebesar Rp200.000');
    expect(message).toContain('- iuran November 2026 sebesar Rp200.000');
    expect(message).toContain('Tagihan berjalan: iuran Desember Rp200.000, jatuh tempo 5 Des 2026');
    expect(message).toContain('Total tagihan Rp600.000');
    expect(message).toContain('transfer Rp600.061');
    expect(message).toContain('BCA 1234567890');
    expect(message).toContain('a.n. Bendahara Fiktif');
  });

  it('menulis tagihan berjalan tanpa blok tunggakan untuk rumah yang tidak menunggak', () => {
    const message = reminderMessage({ ...input, arrears: [] });

    expect(message).not.toContain('Tunggakan:');
    expect(message).toContain('iuran Desember Rp200.000, jatuh tempo 5 Des 2026');
    expect(message).toContain('Total tagihan Rp200.000');
    expect(message).toContain('transfer Rp200.061');
  });

  it('membiarkan placeholder tidak dikenal apa adanya dan memberi catatan rekening kosong', () => {
    const message = reminderMessage({
      ...input,
      bcaAccountNo: '',
      template: '{nama} {tidak_dikenal} {rekening}'
    });

    expect(message).toBe('Kepala Fiktif 6A {tidak_dikenal} (rekening belum diisi di Pengaturan)');
  });
});

describe('receiptMessage', () => {
  it('menyebut nama, bulan yang dilunasi urut, dan nominal tanpa rekening', () => {
    const message = receiptMessage({
      headName: 'Kepala Fiktif 6A',
      billMonths: ['2026-11', '2026-10'],
      amountSen: 40_000_000
    });

    expect(message).toContain('Kepala Fiktif 6A');
    expect(message).toContain('Oktober 2026, November 2026');
    expect(message).toContain('Rp400.000');
    expect(message).not.toContain('rekening');
  });
});
