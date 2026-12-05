const invalidRupiahMessage = 'Format iuran tidak valid. Gunakan angka Rupiah, contoh 200.000 atau 200.000,50.';

export function parseRupiahInput(input: string): { ok: true; valueSen: number } | { ok: false; error: string } {
  const trimmed = input.trim();
  if (trimmed === '') {
    return { ok: false, error: 'Iuran bulanan tidak boleh kosong.' };
  }

  const withoutCurrency = trimmed.replace(/^rp\s*/i, '');
  if (!/^(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d{1,2})?$/.test(withoutCurrency)) {
    return { ok: false, error: invalidRupiahMessage };
  }

  const [wholePart, fractionPart = ''] = withoutCurrency.split(',');
  const whole = BigInt(wholePart.replaceAll('.', ''));
  const fraction = BigInt(fractionPart.padEnd(2, '0') || '0');
  const valueSen = whole * 100n + fraction;
  if (valueSen > BigInt(Number.MAX_SAFE_INTEGER)) {
    return { ok: false, error: 'Nominal iuran terlalu besar.' };
  }
  return { ok: true, valueSen: Number(valueSen) };
}

export function formatRupiahInput(amountSen: number): string {
  const sign = amountSen < 0 ? '-' : '';
  const absolute = Math.abs(amountSen);
  const whole = Math.trunc(absolute / 100);
  const fraction = absolute % 100;
  const grouped = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${sign}${grouped}${fraction === 0 ? '' : `,${String(fraction).padStart(2, '0')}`}`;
}
