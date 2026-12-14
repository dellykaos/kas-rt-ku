import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  api,
  ApiError,
  type Account,
  type Household,
  type PaymentEntry,
  type PaymentPreview
} from './api';
import {
  emptyPaymentForm,
  logReceiptThenOpen,
  paymentPayloadFromForm,
  receiptDraftForPayment,
  type PaymentFormValues
} from './payment-form';
import { formatRupiah } from '../shared/domain.js';

function todayString(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function formatMonth(month: string): string {
  const [year, monthNumber] = month.split('-').map(Number);
  return new Intl.DateTimeFormat('id-ID', { month: 'long', year: 'numeric' }).format(new Date(year, monthNumber - 1, 1));
}

function formatDateTime(value: string): string {
  return new Intl.DateTimeFormat('id-ID', {
    dateStyle: 'medium',
    timeStyle: 'short'
  }).format(new Date(value));
}

function newIdempotencyKey(): string {
  return typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export default function PaymentsPage({ readOnly = false }: { readOnly?: boolean } = {}) {
  const [households, setHouseholds] = useState<Household[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [payments, setPayments] = useState<PaymentEntry[]>([]);
  const [form, setForm] = useState<PaymentFormValues>(() => emptyPaymentForm(todayString()));
  const [preview, setPreview] = useState<PaymentPreview | null>(null);
  const [previewError, setPreviewError] = useState('');
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewRefreshToken, setPreviewRefreshToken] = useState(0);
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState(false);
  const [reversalPendingId, setReversalPendingId] = useState<number | null>(null);
  const [receiptPendingIds, setReceiptPendingIds] = useState<Record<number, boolean>>({});
  const [receiptNotes, setReceiptNotes] = useState<Record<number, string>>({});
  const [manualReceiptUrls, setManualReceiptUrls] = useState<Record<number, string>>({});
  const [idempotencyKey, setIdempotencyKey] = useState(newIdempotencyKey);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const previewSequence = useRef(0);

  useEffect(() => {
    async function loadInitialData() {
      setLoading(true);
      try {
        const [householdRows, accountRows, paymentRows] = await Promise.all([
          api<Household[]>('/api/households'),
          api<Account[]>('/api/accounts'),
          api<PaymentEntry[]>('/api/payments')
        ]);
        setHouseholds(householdRows);
        setAccounts(accountRows);
        setPayments(paymentRows);
        setError('');
      } catch (caught) {
        setError(caught instanceof ApiError ? caught.message : 'Data pembayaran tidak dapat dimuat.');
      } finally {
        setLoading(false);
      }
    }
    void loadInitialData();
  }, []);

  useEffect(() => {
    const monthsCount = Number(form.months_count);
    const canPreview = form.household_id !== ''
      && /^\d{4}-\d{2}-\d{2}$/.test(form.paid_on)
      && Number.isInteger(monthsCount)
      && monthsCount >= 1
      && monthsCount <= 12;
    if (!canPreview) {
      previewSequence.current += 1;
      setPreview(null);
      setPreviewError('');
      setPreviewLoading(false);
      return;
    }

    const sequence = ++previewSequence.current;
    setPreviewLoading(true);
    setPreviewError('');
    void api<PaymentPreview>('/api/payments/preview', {
      method: 'POST',
      body: JSON.stringify({
        household_id: Number(form.household_id),
        paid_on: form.paid_on,
        months_count: monthsCount
      })
    }).then((result) => {
      if (previewSequence.current === sequence) {
        setPreview(result);
        setPreviewLoading(false);
      }
    }).catch((caught) => {
      if (previewSequence.current === sequence) {
        setPreview(null);
        setPreviewError(caught instanceof ApiError ? caught.message : 'Pratinjau alokasi tidak dapat dihitung.');
        setPreviewLoading(false);
      }
    });
  }, [form.household_id, form.paid_on, form.months_count, previewRefreshToken]);

  function updateForm(field: keyof PaymentFormValues, value: string) {
    setForm((current) => ({ ...current, [field]: value }));
  }

  async function reloadPayments() {
    setPayments(await api<PaymentEntry[]>('/api/payments'));
  }

  async function submitPayment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = paymentPayloadFromForm(form);
    if (!parsed.ok) {
      setError(parsed.error);
      setMessage('');
      return;
    }

    setPending(true);
    setError('');
    setMessage('');
    try {
      await api<PaymentEntry>('/api/payments', {
        method: 'POST',
        body: JSON.stringify({ ...parsed.payload, idempotency_key: idempotencyKey })
      });
      setIdempotencyKey(newIdempotencyKey());
      setMessage('Pembayaran tersimpan beserta alokasi bulannya.');
      await reloadPayments();
      setPreviewRefreshToken((current) => current + 1);
      setForm((current) => ({ ...current, months_count: '1' }));
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Pembayaran tidak dapat disimpan.');
    } finally {
      setPending(false);
    }
  }

  async function reversePayment(payment: PaymentEntry) {
    if (!window.confirm(`Batalkan pembayaran ${payment.household_label} sebesar ${formatRupiah(payment.amount_sen)}? Entri asal tetap tersimpan dan entri reversal akan dibuat.`)) {
      return;
    }
    setReversalPendingId(payment.id);
    setError('');
    setMessage('');
    try {
      await api<PaymentEntry>(`/api/payments/${payment.id}/reversal`, { method: 'POST' });
      setMessage(`Entri reversal untuk pembayaran #${payment.id} tersimpan.`);
      await reloadPayments();
      setPreviewRefreshToken((current) => current + 1);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Pembayaran tidak dapat dibatalkan.');
    } finally {
      setReversalPendingId(null);
    }
  }

  async function sendReceipt(payment: PaymentEntry) {
    if (receiptPendingIds[payment.id]) {
      return;
    }
    setReceiptPendingIds((current) => ({ ...current, [payment.id]: true }));
    setReceiptNotes((current) => ({ ...current, [payment.id]: '' }));
    setManualReceiptUrls((current) => ({ ...current, [payment.id]: '' }));
    setError('');
    setMessage('');

    try {
      const outcome = await logReceiptThenOpen(payment, {
        openBlank: () => window.open('', '_blank'),
        openUrl: (url) => window.open(url, '_blank', 'noopener'),
        logReceipt: async (draft) => {
          await api<{ ok: boolean; created_at: string }>(`/api/households/${draft.household_id}/reminders`, {
            method: 'POST',
            body: JSON.stringify({ kind: 'bukti', message: draft.message })
          });
        }
      });

      const noteParts: string[] = [];
      if (outcome.logFailed) {
        noteParts.push(outcome.status === 'opened'
          ? 'Catatan bukti bayar gagal disimpan, tetapi WhatsApp tetap dibuka.'
          : 'Catatan bukti bayar gagal disimpan.');
      }
      if (outcome.popupUncertain) {
        noteParts.push('WhatsApp mungkin sudah terbuka di tab baru. Jika tab baru tidak muncul, gunakan tautan Buka WA manual.');
      }
      if (outcome.popupBlocked) {
        noteParts.push('WhatsApp tidak terbuka di tab baru. Gunakan tautan Buka WA manual.');
      }
      if ((outcome.popupUncertain || outcome.popupBlocked) && outcome.draft) {
        setManualReceiptUrls((current) => ({ ...current, [payment.id]: outcome.draft?.wa_url ?? '' }));
      }
      if (noteParts.length > 0) {
        setReceiptNotes((current) => ({ ...current, [payment.id]: noteParts.join(' ') }));
      }
    } finally {
      setReceiptPendingIds((current) => ({ ...current, [payment.id]: false }));
    }
  }

  return (
    <section className="page-section" aria-labelledby="pembayaran-title">
      <header className="page-heading">
        <p className="eyebrow">Pembayaran</p>
        <h1 id="pembayaran-title">Tandai lunas manual dengan pratinjau bulan</h1>
        <p>Bulan buku dihitung dari tanggal pembayaran, lalu tunggakan tertua, lalu bulan berikutnya. Entri tidak dihapus; koreksi dibuat sebagai reversal.</p>
      </header>

      <div className="payment-layout">
        {!readOnly && (
        <section className="panel" aria-labelledby="payment-form-title">
          <h2 id="payment-form-title">Catat pembayaran</h2>
          <form className="settings-form" onSubmit={submitPayment}>
            <div className="field">
              <label htmlFor="payment_household">Rumah</label>
              <select id="payment_household" value={form.household_id} onChange={(event) => updateForm('household_id', event.target.value)} required>
                <option value="">Pilih kavling</option>
                {households.map((household) => (
                  <option key={household.id} value={household.id}>{household.label} — {household.head_name}</option>
                ))}
              </select>
            </div>
            <div className="field-grid two">
              <div className="field">
                <label htmlFor="paid_on">Tanggal pembayaran</label>
                <input id="paid_on" type="date" value={form.paid_on} onChange={(event) => updateForm('paid_on', event.target.value)} required />
              </div>
              <div className="field">
                <label htmlFor="months_count">Jumlah bulan</label>
                <input id="months_count" type="number" min={1} max={12} inputMode="numeric" value={form.months_count} onChange={(event) => updateForm('months_count', event.target.value)} required />
              </div>
              <div className="field">
                <label htmlFor="method">Metode</label>
                <select id="method" value={form.method} onChange={(event) => updateForm('method', event.target.value)} required>
                  <option value="transfer">Transfer</option>
                  <option value="cash">Tunai</option>
                </select>
              </div>
              <div className="field">
                <label htmlFor="account_id">Akun</label>
                <select id="account_id" value={form.account_id} onChange={(event) => updateForm('account_id', event.target.value)} required>
                  <option value="">Pilih akun</option>
                  {accounts.map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}
                </select>
              </div>
            </div>

            <div className="allocation-preview" aria-live="polite">
              <h2>Pratinjau alokasi</h2>
              {previewLoading && <p className="loading">Menghitung alokasi…</p>}
              {previewError && <p className="form-error" role="alert">{previewError}</p>}
              {preview && !previewLoading && (
                <>
                  <p className="preview-total">Nominal diterima: <strong>{formatRupiah(preview.amount_sen)}</strong></p>
                  <ol className="allocation-months">
                    {preview.allocations.map((allocation) => (
                      <li key={allocation.bill_month}>
                        <span>{allocation.is_opening_arrears ? 'Tunggakan lama' : formatMonth(allocation.bill_month)}</span>
                        {allocation.is_opening_arrears && <em>Blok saldo awal</em>}
                      </li>
                    ))}
                  </ol>
                </>
              )}
              {!preview && !previewLoading && !previewError && <p className="field-help">Pilih rumah, tanggal, dan jumlah bulan untuk melihat alokasi.</p>}
            </div>

            <button className="primary-button" type="submit" disabled={pending || !preview || previewLoading}>
              {pending ? 'Menyimpan…' : 'Simpan pembayaran'}
            </button>
          </form>
        </section>
        )}

        <section className="panel payment-list-panel" aria-labelledby="payment-list-title">
          <h2 id="payment-list-title">Entri pembayaran</h2>
          {loading ? <p className="loading">Memuat entri pembayaran…</p> : payments.length === 0 ? (
            <p className="field-help">Belum ada pembayaran tercatat.</p>
          ) : (
            <div className="payment-list">
              {payments.map((payment) => {
                const reversed = payment.reversed_by_payment_id !== null;
                const isReversal = payment.entry_kind === 'reversal';
                const receiptDraft = receiptDraftForPayment(payment);
                const receiptNote = receiptNotes[payment.id] ?? '';
                const manualReceiptUrl = manualReceiptUrls[payment.id] ?? '';
                return (
                  <article className={`payment-card ${isReversal ? 'is-reversal' : ''} ${reversed ? 'is-reversed' : ''}`} key={payment.id}>
                    <header>
                      <div>
                        <span className="household-label">{payment.household_label}</span>
                        <span className="payment-head-name">{payment.head_name}</span>
                      </div>
                      <div className="payment-amount-block">
                        <strong>{formatRupiah(payment.amount_sen)}</strong>
                        <span className={`status-pill payment-status-${isReversal ? 'reversal' : reversed ? 'reversed' : 'normal'}`}>
                          {isReversal ? 'Reversal' : reversed ? 'Dibatalkan' : 'Tercatat'}
                        </span>
                      </div>
                    </header>
                    <dl className="household-facts payment-facts">
                      <div><dt>Waktu catat</dt><dd>{formatDateTime(payment.created_at)}</dd></div>
                      <div><dt>Tanggal bayar</dt><dd>{payment.paid_on}</dd></div>
                      <div><dt>Metode</dt><dd>{payment.method === 'transfer' ? 'Transfer' : 'Tunai'}</dd></div>
                      <div><dt>Akun</dt><dd>{payment.account_name}</dd></div>
                      <div><dt>Pencatat</dt><dd>{payment.recorded_by_username}</dd></div>
                      <div><dt>Jumlah</dt><dd>{payment.months_count} bulan</dd></div>
                    </dl>
                    <div className="allocation-list">
                      {payment.allocations.map((allocation, index) => (
                        <span key={`${allocation.bill_month}-${index}`}>
                          {allocation.is_opening_arrears ? 'Tunggakan lama' : formatMonth(allocation.bill_month)}
                        </span>
                      ))}
                    </div>
                    {isReversal && <p className="payment-pair-note">Membalikkan entri #{payment.reverses_payment_id}.</p>}
                    {reversed && <p className="payment-pair-note">Dibatalkan oleh entri #{payment.reversed_by_payment_id}.</p>}
                    {!readOnly && !isReversal && !reversed && (
                      <>
                        <div className="button-row card-actions">
                          {receiptDraft && (
                            <button
                              className="quiet-button receipt-button"
                              type="button"
                              disabled={receiptPendingIds[payment.id] === true}
                              onClick={() => void sendReceipt(payment)}
                            >
                              {receiptPendingIds[payment.id] === true ? 'Memproses…' : 'Kirim bukti'}
                            </button>
                          )}
                          <button className="danger-button" type="button" disabled={reversalPendingId === payment.id} onClick={() => void reversePayment(payment)}>
                            {reversalPendingId === payment.id ? 'Membatalkan…' : 'Batalkan'}
                          </button>
                        </div>
                        {(receiptNote || manualReceiptUrl) && (
                          <div className="receipt-feedback">
                            {receiptNote && <p className="reminder-note" role="status">{receiptNote}</p>}
                            {manualReceiptUrl && (
                              <a className="manual-wa-link" href={manualReceiptUrl} target="_blank" rel="noopener noreferrer">
                                Buka WA manual
                              </a>
                            )}
                          </div>
                        )}
                      </>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {error && <p className="form-error" role="alert">{error}</p>}
      {message && <p className="form-success" role="status">{message}</p>}
    </section>
  );
}
