import { useEffect, useState, type FormEvent } from 'react';
import { api, ApiError, type CashOpeningResponse, type Settings } from './api';
import { cashOpeningPayloadFromForm } from './cash-form';
import { formatRupiahInput } from './rupiah-input';
import { cashBookPeriod } from '../shared/cash-ledger.js';
import { formatRupiah, isValidMonth } from '../shared/domain.js';

type OpeningForm = {
  month: string;
  bcaRupiah: string;
  cashRupiah: string;
};

function formatDate(value: string): string {
  const [year, month, day] = value.split('-').map(Number);
  return new Intl.DateTimeFormat('id-ID', { dateStyle: 'long' }).format(new Date(year, month - 1, day));
}

function formatDateTime(value: string): string {
  return new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
}

function openingErrorMessage(caught: unknown, fallback: string): string {
  if (caught instanceof ApiError) {
    if (caught.message === 'CASH_OPENING_LOCKED') {
      return 'Saldo awal sudah dikonfirmasi. Data terbaru dimuat ulang; gunakan alur Koreksi saldo di halaman Kas bila perlu penyesuaian.';
    }
    return caught.message;
  }
  return fallback;
}

export default function CashOpeningSettings({ settings }: { settings: Settings }) {
  const [opening, setOpening] = useState<CashOpeningResponse | null>(null);
  const [form, setForm] = useState<OpeningForm>({ month: '', bcaRupiah: '', cashRupiah: '' });
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  async function loadOpening() {
    const result = await api<CashOpeningResponse>('/api/cash-opening');
    setOpening(result);
    const balanceFor = (accountId: string) => result.balances.find((row) => row.accountId === accountId)?.openingBalanceSen ?? 0;
    if (result.status === 'unconfigured') {
      setForm((current) => ({
        month: current.month,
        bcaRupiah: current.bcaRupiah,
        cashRupiah: current.cashRupiah
      }));
    } else {
      setForm({
        month: result.month ?? '',
        bcaRupiah: formatRupiahInput(balanceFor('bca')),
        cashRupiah: formatRupiahInput(balanceFor('cash'))
      });
    }
    return result;
  }

  useEffect(() => {
    setLoading(true);
    loadOpening()
      .then(() => setError(''))
      .catch((caught) => setError(openingErrorMessage(caught, 'Status saldo awal tidak dapat dimuat.')))
      .finally(() => setLoading(false));
  }, []);

  function update(field: keyof OpeningForm, value: string) {
    setForm((current) => ({ ...current, [field]: value }));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = cashOpeningPayloadFromForm(form);
    setError('');
    setMessage('');
    if (!parsed.ok) {
      setError(parsed.error);
      return;
    }

    const confirmation = [
      `Bulan buku pertama: ${parsed.payload.month}`,
      `Saldo Rekening BCA: ${formatRupiah(parsed.payload.balances.bca)}`,
      `Saldo Cash: ${formatRupiah(parsed.payload.balances.cash)}`,
      '',
      'Kedua nominal akan dikunci bersamaan dan tidak dapat diedit kembali. Lanjutkan?'
    ].join('\n');
    if (!window.confirm(confirmation)) {
      return;
    }

    setPending(true);
    try {
      const result = await api<CashOpeningResponse>('/api/cash-opening/confirm', {
        method: 'POST',
        body: JSON.stringify(parsed.payload)
      });
      setOpening(result);
      setMessage('Saldo awal kedua akun sudah dikunci. Koreksi berikutnya dilakukan lewat transaksi di halaman Kas.');
    } catch (caught) {
      setError(openingErrorMessage(caught, 'Saldo awal tidak dapat dikonfirmasi.'));
      if (caught instanceof ApiError && caught.status === 409) {
        await loadOpening().catch(() => undefined);
      }
    } finally {
      setPending(false);
    }
  }

  if (loading) {
    return <section className="panel cash-opening-panel" aria-label="Status saldo awal"><p className="loading">Memuat status saldo awal…</p></section>;
  }

  if (!opening) {
    return (
      <section className="panel cash-opening-panel" aria-label="Status saldo awal">
        <h2>Tetapkan saldo awal</h2>
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="button-row">
          <button className="quiet-button" type="button" onClick={() => {
            setLoading(true);
            void loadOpening().catch((caught) => setError(openingErrorMessage(caught, 'Status saldo awal tidak dapat dimuat.'))).finally(() => setLoading(false));
          }}>Coba lagi</button>
        </div>
      </section>
    );
  }

  const confirmed = opening.status === 'confirmed';
  const balanceFor = (accountId: string) => opening.balances.find((row) => row.accountId === accountId)?.openingBalanceSen ?? 0;
  const cutoffSettings = {
    billingOpenDay: settings.billing_open_day,
    bookCutoffDay: settings.book_cutoff_day
  };
  const startDate = !confirmed && isValidMonth(form.month)
    ? cashBookPeriod(form.month, cutoffSettings).startDate
    : null;

  return (
    <section className="panel cash-opening-panel" aria-labelledby="cash-opening-title">
      <div className="panel-heading-row">
        <div>
          <h2 id="cash-opening-title">Tetapkan saldo awal</h2>
          <p className="field-help">
            Titik awal ini mencegah pembayaran lama dihitung dua kali sebagai kas. Nominal terkunci setelah konfirmasi.
          </p>
        </div>
        <span className={`status-pill ${confirmed ? 'status-dihuni' : 'status-kosong'}`}>{confirmed ? 'Terkunci' : 'Belum ditetapkan'}</span>
      </div>

      {confirmed ? (
        <div className="opening-readonly">
          <dl className="household-facts payment-facts">
            <div><dt>Bulan buku pertama</dt><dd>{opening.month}</dd></div>
            <div><dt>Dikonfirmasi</dt><dd>{opening.confirmedAt ? formatDateTime(opening.confirmedAt) : '-'}</dd></div>
            <div><dt>Saldo Rekening BCA</dt><dd>{formatRupiah(balanceFor('bca'))}</dd></div>
            <div><dt>Saldo Cash</dt><dd>{formatRupiah(balanceFor('cash'))}</dd></div>
          </dl>
          <p className="field-help">Nominal saldo awal tidak dapat diedit. Bila perlu penyesuaian, catat lewat alur Koreksi saldo di halaman Kas agar perubahan berjejak.</p>
          {error && <p className="form-error" role="alert">{error}</p>}
          {message && <p className="form-success" role="status">{message}</p>}
        </div>
      ) : (
        <form className="settings-form opening-form" onSubmit={submit}>
          <div className="field-grid three">
            <div className="field">
              <label htmlFor="cash_opening_month">Bulan buku pertama</label>
              <input id="cash_opening_month" type="month" value={form.month} onChange={(event) => update('month', event.target.value)} required />
            </div>
            <div className="field">
              <label htmlFor="opening_bca">Saldo Rekening BCA (Rp)</label>
              <input id="opening_bca" inputMode="decimal" value={form.bcaRupiah} onChange={(event) => update('bcaRupiah', event.target.value)} required />
            </div>
            <div className="field">
              <label htmlFor="opening_cash">Saldo Cash (Rp)</label>
              <input id="opening_cash" inputMode="decimal" value={form.cashRupiah} onChange={(event) => update('cashRupiah', event.target.value)} required />
            </div>
          </div>
          {startDate && (
            <p className="field-help">Pembukuan kas dimulai pada <strong>{formatDate(startDate)}</strong>. Mutasi sebelum tanggal ini tetap menjadi riwayat iuran, bukan arus kas.</p>
          )}
          {error && <p className="form-error" role="alert">{error}</p>}
          {message && <p className="form-success" role="status">{message}</p>}
          <button className="primary-button" type="submit" disabled={pending}>
            {pending ? 'Mengonfirmasi…' : 'Konfirmasi kedua saldo awal'}
          </button>
        </form>
      )}
    </section>
  );
}
