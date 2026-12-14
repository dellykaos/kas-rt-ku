import { useEffect, useState, type FormEvent } from 'react';
import {
  api,
  ApiError,
  type BankImportResponse,
  type BankTxMatch,
  type Household,
  type SenderAlias,
  type Settings
} from './api';
import { defaultManualMonths, manualConfirmPayloadFromForm, type ManualConfirmFormValues } from './bank-import-form';
import { formatRupiah } from '../shared/domain.js';
import { prepareBcaImport, type PreparedBcaImport } from '../shared/bca.js';

const reasonLabels: Record<string, string> = {
  'unique-code-remainder': 'Kode rumah cocok, sisanya bukan kelipatan iuran',
  'rounded-amount': 'Nominal mirip iuran tanpa kode rumah',
  'transfer-note': 'Berita transfer menyebut kavling',
  'sender-alias': 'Pengirim dikenali dari konfirmasi sebelumnya',
  'unique-code': 'Kode unik cocok'
};

function formatDate(value: string): string {
  const [year, month, day] = value.split('-').map(Number);
  return new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium' }).format(new Date(year, month - 1, day));
}

function formatMonth(month: string): string {
  const [year, monthNumber] = month.split('-').map(Number);
  return new Intl.DateTimeFormat('id-ID', { month: 'long', year: 'numeric' }).format(new Date(year, monthNumber - 1, 1));
}

export default function BankImportPage() {
  const [households, setHouseholds] = useState<Household[]>([]);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [senderAliases, setSenderAliases] = useState<SenderAlias[]>([]);
  const [manualRows, setManualRows] = useState<BankTxMatch[]>([]);
  const [manualDrafts, setManualDrafts] = useState<Record<number, ManualConfirmFormValues>>({});
  const [senderMemory, setSenderMemory] = useState<Record<string, string>>({});
  const [prepared, setPrepared] = useState<PreparedBcaImport | null>(null);
  const [importResult, setImportResult] = useState<BankImportResponse | null>(null);
  const [fileInputKey, setFileInputKey] = useState(0);
  const [loading, setLoading] = useState(true);
  const [parsing, setParsing] = useState(false);
  const [importing, setImporting] = useState(false);
  const [actionPendingId, setActionPendingId] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  useEffect(() => {
    async function loadInitialData() {
      setLoading(true);
      try {
        const [householdRows, settingsValues, aliases, manual] = await Promise.all([
          api<Household[]>('/api/households'),
          api<Settings>('/api/settings'),
          api<SenderAlias[]>('/api/sender-aliases'),
          api<BankTxMatch[]>('/api/bank-transactions/manual')
        ]);
        setHouseholds(householdRows);
        setSettings(settingsValues);
        setSenderAliases(aliases);
        setManualRows(manual);
        setError('');
      } catch (caught) {
        setError(caught instanceof ApiError ? caught.message : 'Data impor bank tidak dapat dimuat.');
      } finally {
        setLoading(false);
      }
    }
    void loadInitialData();
  }, []);

  async function reloadManual() {
    const [manual, aliases] = await Promise.all([
      api<BankTxMatch[]>('/api/bank-transactions/manual'),
      api<SenderAlias[]>('/api/sender-aliases')
    ]);
    setManualRows(manual);
    setSenderAliases(aliases);
  }

  async function readFile(file: File) {
    if (!settings) {
      setError('Pengaturan belum dimuat. Coba lagi sebentar.');
      return;
    }
    setParsing(true);
    setError('');
    setMessage('');
    setImportResult(null);
    setPrepared(null);
    try {
      const csv = await file.text();
      const result = await prepareBcaImport(csv, {
        households: households.map((household) => ({
          id: household.id,
          label: household.label,
          uniqueCode: household.unique_code
        })),
        senderAliases: senderAliases.map((alias) => ({
          senderName: alias.sender_name,
          householdId: alias.household_id
        })),
        monthlyFeeSen: settings.monthly_fee_sen,
        billingOpenDay: settings.billing_open_day,
        bookCutoffDay: settings.book_cutoff_day
      });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setPrepared(result.value);
      const remembered: Record<string, string> = {};
      for (const transaction of result.value.transactions) {
        if ((transaction.classification === 'auto' || transaction.classification === 'manual') && transaction.senderName) {
          remembered[transaction.dedupeKey] = transaction.senderName;
        }
      }
      setSenderMemory((current) => ({ ...current, ...remembered }));
    } catch {
      setError('File tidak dapat dibaca di perangkat ini.');
    } finally {
      setParsing(false);
    }
  }

  async function submitImport(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!prepared) {
      return;
    }
    setImporting(true);
    setError('');
    setMessage('');
    try {
      const result = await api<BankImportResponse>('/api/bank-imports', {
        method: 'POST',
        body: JSON.stringify(prepared.payload)
      });
      setImportResult(result);
      setPrepared(null);
      setFileInputKey((current) => current + 1);
      await reloadManual();
      setMessage(`Impor selesai: ${result.auto_count} cocok otomatis, ${result.manual_count} masuk antrean manual, ${result.duplicate_count} duplikat dilewati.`);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Hasil impor tidak dapat disimpan.');
    } finally {
      setImporting(false);
    }
  }

  function draftFor(row: BankTxMatch): ManualConfirmFormValues {
    return manualDrafts[row.id] ?? {
      household_id: row.household_id === null ? '' : String(row.household_id),
      months_count: String(defaultManualMonths(row.amount_sen, settings?.monthly_fee_sen ?? 20_000_000)),
      sender_name: senderMemory[row.dedupe_key] ?? ''
    };
  }

  function updateDraft(row: BankTxMatch, patch: Partial<ManualConfirmFormValues>) {
    setManualDrafts((current) => ({
      ...current,
      [row.id]: { ...draftFor(row), ...patch }
    }));
  }

  async function confirmManual(row: BankTxMatch) {
    const parsed = manualConfirmPayloadFromForm(draftFor(row));
    if (!parsed.ok) {
      setError(parsed.error);
      setMessage('');
      return;
    }
    setActionPendingId(row.id);
    setError('');
    setMessage('');
    try {
      await api(`/api/bank-transactions/${row.id}/confirm`, {
        method: 'POST',
        body: JSON.stringify(parsed.payload)
      });
      await reloadManual();
      setMessage(`Transaksi ${formatRupiah(row.amount_sen)} dikonfirmasi sebagai iuran.`);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Transaksi manual tidak dapat dikonfirmasi.');
    } finally {
      setActionPendingId(null);
    }
  }

  async function discardManual(row: BankTxMatch) {
    if (!window.confirm(`Buang transaksi ${formatRupiah(row.amount_sen)} sebagai bukan iuran? Transaksi tidak akan disimpan sebagai pembayaran.`)) {
      return;
    }
    setActionPendingId(row.id);
    setError('');
    setMessage('');
    try {
      await api(`/api/bank-transactions/${row.id}/not-iuran`, { method: 'POST' });
      await reloadManual();
      setMessage('Transaksi dibuang dari antrean manual.');
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Transaksi tidak dapat dibuang.');
    } finally {
      setActionPendingId(null);
    }
  }

  const pendingCount = prepared?.summary.pendingCount ?? importResult?.pending_count ?? 0;
  const autoPreview = prepared?.transactions.filter((transaction) => transaction.classification === 'auto') ?? [];
  const manualPreview = prepared?.transactions.filter((transaction) => transaction.classification === 'manual') ?? [];

  return (
    <section className="page-section" aria-labelledby="impor-title">
      <header className="page-heading">
        <p className="eyebrow">Impor BCA</p>
        <h1 id="impor-title">Impor mutasi KlikBCA dengan filter privasi</h1>
        <p>CSV dibaca dan disaring di perangkat ini. Transaksi yang dibuang tidak dikirim atau disimpan; antrean manual hanya menyimpan tanggal, nominal, hash dedupe, dan kandidat rumah.</p>
      </header>

      <div className="import-layout">
        <section className="panel" aria-labelledby="upload-bca-title">
          <h2 id="upload-bca-title">Pilih CSV mutasi</h2>
          {loading ? <p className="loading">Memuat data rumah dan pengaturan…</p> : (
            <>
              <div className="field">
                <label htmlFor="bca_file">File CSV KlikBCA</label>
                <input
                  key={fileInputKey}
                  id="bca_file"
                  type="file"
                  accept=".csv,text/csv"
                  disabled={parsing || importing}
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) {
                      void readFile(file);
                    }
                  }}
                />
              </div>
              {parsing && <p className="loading">Membaca dan menyaring CSV di perangkat…</p>}
              {pendingCount > 0 && <p className="import-warning" role="status">{pendingCount} transaksi pending, impor lagi besok</p>}
            </>
          )}
        </section>

        {prepared && (
          <section className="panel" aria-labelledby="preview-import-title">
            <h2 id="preview-import-title">Hasil filter di perangkat</h2>
            <dl className="import-summary">
              <div><dt>Cocok otomatis</dt><dd>{prepared.summary.autoCount}</dd></div>
              <div><dt>Antrean manual</dt><dd>{prepared.summary.manualCount}</dd></div>
              <div><dt>Dibuang</dt><dd>{prepared.summary.discardedCount}</dd></div>
              <div><dt>Pending</dt><dd>{prepared.summary.pendingCount}</dd></div>
            </dl>

            {autoPreview.length > 0 && (
              <div className="bank-preview-group">
                <h3>Cocok otomatis</h3>
                {autoPreview.map((transaction) => (
                  <article className="bank-preview-row" key={transaction.dedupeKey}>
                    <strong>{transaction.householdLabel}</strong>
                    <span>{transaction.txDate ? formatDate(transaction.txDate) : 'Pending'}</span>
                    <span>{formatRupiah(transaction.amountSen)}</span>
                    <span>{transaction.monthsCount} bulan • kas {transaction.bookMonth ? formatMonth(transaction.bookMonth) : '—'}</span>
                  </article>
                ))}
              </div>
            )}

            {manualPreview.length > 0 && (
              <div className="bank-preview-group">
                <h3>Masuk antrean manual</h3>
                {manualPreview.map((transaction) => (
                  <article className="bank-preview-row" key={transaction.dedupeKey}>
                    <strong>{formatRupiah(transaction.amountSen)}</strong>
                    <span>{transaction.txDate ? formatDate(transaction.txDate) : 'Pending'}</span>
                    <span>{reasonLabels[transaction.matchReason] ?? 'Perlu konfirmasi'}</span>
                    {transaction.senderName && <span>Pengirim terbaca: {transaction.senderName}</span>}
                  </article>
                ))}
              </div>
            )}

            <form onSubmit={submitImport}>
              <button className="primary-button" type="submit" disabled={importing || prepared.payload.rows.length === 0}>
                {importing ? 'Menyimpan…' : 'Simpan hasil impor'}
              </button>
            </form>
          </section>
        )}
      </div>

      {error && <p className="form-error" role="alert">{error}</p>}
      {message && <p className="form-success" role="status">{message}</p>}

      <section className="panel manual-queue-panel" aria-labelledby="manual-queue-title">
        <h2 id="manual-queue-title">Antrean manual</h2>
        {manualRows.length === 0 ? (
          <p className="field-help">Tidak ada transaksi yang menunggu konfirmasi.</p>
        ) : (
          <div className="bank-tx-list">
            {manualRows.map((row) => {
              const draft = draftFor(row);
              return (
                <article className="bank-tx-card" key={row.id}>
                  <header>
                    <div>
                      <strong>{formatRupiah(row.amount_sen)}</strong>
                      <span>{formatDate(row.tx_date)} • kas {formatMonth(row.book_month)}</span>
                    </div>
                    {row.household_label && <span className="status-pill">Kandidat {row.household_label}</span>}
                  </header>
                  <p className="field-help">{reasonLabels[row.match_reason] ?? 'Perlu konfirmasi bendahara.'}</p>
                  <div className="manual-confirm-grid">
                    <label>
                      Rumah
                      <select value={draft.household_id} onChange={(event) => updateDraft(row, { household_id: event.target.value })}>
                        <option value="">Pilih kavling</option>
                        {households.map((household) => (
                          <option key={household.id} value={household.id}>{household.label} — {household.head_name}</option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Jumlah bulan
                      <input inputMode="numeric" value={draft.months_count} onChange={(event) => updateDraft(row, { months_count: event.target.value })} />
                    </label>
                    <label>
                      Nama pengirim untuk diingat (opsional)
                      <input value={draft.sender_name} onChange={(event) => updateDraft(row, { sender_name: event.target.value })} placeholder="Hanya disimpan setelah dikonfirmasi" />
                    </label>
                  </div>
                  <div className="button-row card-actions">
                    <button className="primary-button" type="button" disabled={actionPendingId === row.id} onClick={() => void confirmManual(row)}>
                      {actionPendingId === row.id ? 'Memproses…' : 'Konfirmasi iuran'}
                    </button>
                    <button className="danger-button" type="button" disabled={actionPendingId === row.id} onClick={() => void discardManual(row)}>
                      Bukan iuran
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </section>
  );
}
