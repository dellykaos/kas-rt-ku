import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  api,
  ApiError,
  uploadCashTransactionReceipt,
  type Account,
  type CashBookResponse,
  type CashOpeningResponse,
  type CashTransactionEntry,
  type ExpenseCategory,
  type Settings
} from './api';
import {
  balanceCorrectionPayloadFromForm,
  cashTransactionPayloadFromForm,
  emptyCashTransactionForm,
  type CashTransactionFormValues
} from './cash-form';
import { prepareReceiptImage } from './receipt-image';
import { cashBookPeriod } from '../shared/cash-ledger.js';
import { bookMonth, formatRupiah, isValidDate, isValidMonth, type BillingSettings } from '../shared/domain.js';

function todayString(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function newIdempotencyKey(): string {
  return typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function formatMonth(month: string): string {
  if (!isValidMonth(month)) {
    return 'Periode belum dipilih';
  }
  const [year, monthNumber] = month.split('-').map(Number);
  return new Intl.DateTimeFormat('id-ID', { month: 'long', year: 'numeric' }).format(new Date(year, monthNumber - 1, 1));
}

function formatDate(value: string): string {
  const [year, month, day] = value.split('-').map(Number);
  return new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(year, month - 1, day));
}

function formatDateTime(value: string): string {
  return new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
}

function kindLabel(kind: CashTransactionEntry['kind']): string {
  if (kind === 'expense') {
    return 'Pengeluaran';
  }
  if (kind === 'other_income') {
    return 'Pemasukan lain';
  }
  return 'Pindah dana';
}

function cashErrorMessage(caught: unknown, fallback: string): string {
  if (caught instanceof ApiError) {
    if (caught.message === 'CASH_OPENING_REQUIRED') {
      return 'Saldo awal kas belum ditetapkan. Buka Pengaturan dan konfirmasi saldo awal terlebih dahulu.';
    }
    if (caught.message === 'BEFORE_CASH_OPENING') {
      return 'Tanggal transaksi berada sebelum awal pembukuan kas. Pilih tanggal pada atau setelah titik awal.';
    }
    if (caught.message === 'CASH_TX_PERIOD_MISMATCH') {
      return 'Tanggal transaksi tidak cocok dengan periode buku yang dipilih. Periksa batas tanggal 25–24.';
    }
    return caught.message;
  }
  return fallback;
}

type PreparedReceiptState = {
  blob: Blob;
  previewUrl: string;
  size: number;
};

type CorrectionForm = {
  direction: string;
  accountId: string;
  amountRupiah: string;
  note: string;
};

const emptyCorrectionForm: CorrectionForm = {
  direction: 'increase',
  accountId: '',
  amountRupiah: '',
  note: ''
};

export default function CashPage({ onOpenSettings, initialMonth, readOnly = false }: { onOpenSettings: () => void; initialMonth?: string; readOnly?: boolean }) {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [opening, setOpening] = useState<CashOpeningResponse | null>(null);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [categories, setCategories] = useState<ExpenseCategory[]>([]);
  const [transactions, setTransactions] = useState<CashTransactionEntry[]>([]);
  const [cashBook, setCashBook] = useState<CashBookResponse | null>(null);
  const [period, setPeriod] = useState(() => initialMonth && isValidMonth(initialMonth) ? initialMonth : bookMonth(todayString()));
  const [loading, setLoading] = useState(true);
  const [periodLoading, setPeriodLoading] = useState(false);
  const [reloadToken, setReloadToken] = useState(0);
  const [bootError, setBootError] = useState('');
  const [periodError, setPeriodError] = useState('');
  const [actionError, setActionError] = useState('');
  const [message, setMessage] = useState('');
  const [txForm, setTxForm] = useState<CashTransactionFormValues>(() => emptyCashTransactionForm(todayString()));
  const [txIdempotencyKey, setTxIdempotencyKey] = useState(newIdempotencyKey);
  const [submitPending, setSubmitPending] = useState(false);
  const [reversalPendingId, setReversalPendingId] = useState<number | null>(null);
  const [newCategoryName, setNewCategoryName] = useState('');
  const [categoryPending, setCategoryPending] = useState(false);
  const [categoryError, setCategoryError] = useState('');
  const [receipt, setReceipt] = useState<PreparedReceiptState | null>(null);
  const [receiptProcessing, setReceiptProcessing] = useState(false);
  const [receiptError, setReceiptError] = useState('');
  const [receiptInputKey, setReceiptInputKey] = useState(0);
  const [failedReceiptUpload, setFailedReceiptUpload] = useState<{ transactionId: number; receipt: PreparedReceiptState; message: string } | null>(null);
  const [receiptRetryPending, setReceiptRetryPending] = useState(false);
  const [correctionForm, setCorrectionForm] = useState<CorrectionForm>(emptyCorrectionForm);
  const [correctionIdempotencyKey, setCorrectionIdempotencyKey] = useState(newIdempotencyKey);
  const [correctionPending, setCorrectionPending] = useState(false);
  const receiptSequence = useRef(0);

  const billingSettings: BillingSettings = settings
    ? { billingOpenDay: settings.billing_open_day, bookCutoffDay: settings.book_cutoff_day }
    : { billingOpenDay: 25, bookCutoffDay: 24 };
  const openingStartDate = opening?.status === 'confirmed' && opening.month
    ? cashBookPeriod(opening.month, billingSettings).startDate
    : null;

  async function loadBootstrap() {
    setLoading(true);
    setBootError('');
    try {
      const [settingsResult, openingResult, accountRows, categoryRows] = await Promise.all([
        api<Settings>('/api/settings'),
        api<CashOpeningResponse>('/api/cash-opening'),
        api<Account[]>('/api/accounts'),
        api<ExpenseCategory[]>('/api/expense-categories')
      ]);
      const nextBillingSettings = {
        billingOpenDay: settingsResult.billing_open_day,
        bookCutoffDay: settingsResult.book_cutoff_day
      };
      setSettings(settingsResult);
      setOpening(openingResult);
      setAccounts(accountRows);
      setCategories(categoryRows);
      setPeriod(bookMonth(todayString(), nextBillingSettings));
      setTxForm(emptyCashTransactionForm(todayString()));
    } catch (caught) {
      setBootError(cashErrorMessage(caught, 'Data kas tidak dapat dimuat.'));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadBootstrap();
  }, []);

  useEffect(() => {
    if (!opening || opening.status !== 'confirmed' || !isValidMonth(period)) {
      return;
    }
    let cancelled = false;
    async function loadPeriodData() {
      setPeriodLoading(true);
      setPeriodError('');
      try {
        const [book, rows] = await Promise.all([
          api<CashBookResponse>(`/api/cash-book?month=${encodeURIComponent(period)}`),
          api<CashTransactionEntry[]>(`/api/cash-transactions?month=${encodeURIComponent(period)}`)
        ]);
        if (!cancelled) {
          setCashBook(book);
          setTransactions(rows);
        }
      } catch (caught) {
        if (!cancelled) {
          setPeriodError(cashErrorMessage(caught, 'Data periode kas tidak dapat dimuat.'));
        }
      } finally {
        if (!cancelled) {
          setPeriodLoading(false);
        }
      }
    }
    void loadPeriodData();
    return () => {
      cancelled = true;
    };
  }, [opening, period, reloadToken]);

  function refreshPeriod() {
    setReloadToken((current) => current + 1);
  }

  function updateTxForm(field: keyof CashTransactionFormValues, value: string) {
    if (field === 'kind' && value !== 'expense') {
      clearReceipt();
    }
    setTxForm((current) => {
      const next = { ...current, [field]: value };
      if (field === 'kind') {
        next.categoryId = value === 'expense' ? current.categoryId : '';
        next.transferToAccountId = value === 'transfer' ? current.transferToAccountId : '';
      }
      return next;
    });
  }

  function changePeriod(value: string) {
    setPeriod(value);
    if (!isValidMonth(value)) {
      setPeriodError('Periode buku harus dipilih.');
      return;
    }
    if (!openingStartDate) {
      return;
    }
    const bounds = cashBookPeriod(value, billingSettings);
    setTxForm((current) => {
      if (isValidDate(current.txDate) && bookMonth(current.txDate, billingSettings) === value) {
        return current;
      }
      const today = todayString();
      const fallbackDate = bookMonth(today, billingSettings) === value ? today : bounds.startDate;
      return { ...current, txDate: fallbackDate };
    });
  }

  function clearReceipt({ revoke = true }: { revoke?: boolean } = {}) {
    if (receipt && revoke) {
      URL.revokeObjectURL(receipt.previewUrl);
    }
    setReceipt(null);
    setReceiptError('');
    setReceiptInputKey((current) => current + 1);
  }

  async function handleReceiptSelection(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    const sequence = ++receiptSequence.current;
    if (!file) {
      clearReceipt();
      return;
    }
    setReceiptProcessing(true);
    setReceiptError('');
    try {
      const prepared = await prepareReceiptImage(file);
      if (receiptSequence.current !== sequence) {
        return;
      }
      if (receipt) {
        URL.revokeObjectURL(receipt.previewUrl);
      }
      setReceipt({
        blob: prepared.blob,
        previewUrl: URL.createObjectURL(prepared.blob),
        size: prepared.size
      });
    } catch (caught) {
      if (receiptSequence.current === sequence) {
        setReceipt(null);
        setReceiptInputKey((current) => current + 1);
        setReceiptError(caught instanceof Error ? caught.message : 'Foto nota tidak dapat diproses.');
      }
    } finally {
      if (receiptSequence.current === sequence) {
        setReceiptProcessing(false);
      }
    }
  }

  async function submitTransaction(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!openingStartDate) {
      return;
    }
    setActionError('');
    setMessage('');
    const parsed = cashTransactionPayloadFromForm(txForm, {
      period,
      settings: billingSettings,
      openingStartDate,
      idempotencyKey: txIdempotencyKey
    });
    if (!parsed.ok) {
      setActionError(parsed.error);
      return;
    }

    setSubmitPending(true);
    try {
      const created = await api<CashTransactionEntry>('/api/cash-transactions', {
        method: 'POST',
        body: JSON.stringify(parsed.payload)
      });

      let receiptFailed = false;
      if (receipt && txForm.kind === 'expense') {
        try {
          await uploadCashTransactionReceipt(created.id, receipt.blob);
          URL.revokeObjectURL(receipt.previewUrl);
        } catch (caught) {
          receiptFailed = true;
          setFailedReceiptUpload({
            transactionId: created.id,
            receipt,
            message: cashErrorMessage(caught, 'Foto nota tidak dapat diunggah.')
          });
        }
      }

      setReceipt(null);
      setReceiptInputKey((current) => current + 1);
      setTxIdempotencyKey(newIdempotencyKey());
      setTxForm((current) => ({
        ...current,
        description: '',
        amountRupiah: '',
        transferToAccountId: '',
        categoryId: current.kind === 'expense' ? current.categoryId : ''
      }));
      setMessage(receiptFailed
        ? `Transaksi #${created.id} tersimpan, tetapi foto notanya belum terunggah.`
        : `Transaksi #${created.id} tersimpan.`);
      refreshPeriod();
    } catch (caught) {
      setActionError(cashErrorMessage(caught, 'Transaksi kas tidak dapat disimpan.'));
    } finally {
      setSubmitPending(false);
    }
  }

  async function retryFailedReceipt() {
    if (!failedReceiptUpload) {
      return;
    }
    setReceiptRetryPending(true);
    setActionError('');
    try {
      await uploadCashTransactionReceipt(failedReceiptUpload.transactionId, failedReceiptUpload.receipt.blob);
      URL.revokeObjectURL(failedReceiptUpload.receipt.previewUrl);
      setFailedReceiptUpload(null);
      setMessage(`Foto nota untuk transaksi #${failedReceiptUpload.transactionId} tersimpan.`);
      refreshPeriod();
    } catch (caught) {
      setFailedReceiptUpload((current) => current
        ? { ...current, message: cashErrorMessage(caught, 'Foto nota masih belum dapat diunggah.') }
        : current);
    } finally {
      setReceiptRetryPending(false);
    }
  }

  async function addCategory() {
    const name = newCategoryName.trim();
    setCategoryError('');
    if (name === '') {
      setCategoryError('Nama kategori wajib diisi.');
      return;
    }
    setCategoryPending(true);
    try {
      const created = await api<ExpenseCategory>('/api/expense-categories', {
        method: 'POST',
        body: JSON.stringify({ name })
      });
      setCategories((current) => [...current, created].sort((a, b) => a.id - b.id));
      setTxForm((current) => ({ ...current, categoryId: String(created.id) }));
      setNewCategoryName('');
    } catch (caught) {
      setCategoryError(cashErrorMessage(caught, 'Kategori tidak dapat disimpan.'));
    } finally {
      setCategoryPending(false);
    }
  }

  async function reverseTransaction(transaction: CashTransactionEntry) {
    const confirmation = `Buat koreksi untuk transaksi #${transaction.id} sebesar ${formatRupiah(transaction.amountSen)}?\n\nEntri reversal dibuat dengan tanggal hari ini. Transaksi asal tetap tersimpan, dan laporan periode lama tidak diubah oleh reversal.`;
    if (!window.confirm(confirmation)) {
      return;
    }
    setReversalPendingId(transaction.id);
    setActionError('');
    setMessage('');
    try {
      const reversal = await api<CashTransactionEntry>(`/api/cash-transactions/${transaction.id}/reverse`, { method: 'POST' });
      setMessage(`Koreksi transaksi #${transaction.id} tersimpan sebagai entri #${reversal.id} bertanggal ${reversal.txDate}.`);
      refreshPeriod();
    } catch (caught) {
      setActionError(cashErrorMessage(caught, 'Koreksi transaksi tidak dapat disimpan.'));
    } finally {
      setReversalPendingId(null);
    }
  }

  function updateCorrectionForm(field: keyof CorrectionForm, value: string) {
    setCorrectionForm((current) => ({ ...current, [field]: value }));
  }

  async function submitCorrection(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!openingStartDate) {
      return;
    }
    setActionError('');
    setMessage('');
    const today = todayString();
    const correctionPeriod = bookMonth(today, billingSettings);
    const correctionCategory = categories.find(isCorrectionCategory);
    const parsed = balanceCorrectionPayloadFromForm(correctionForm, {
      today,
      period: correctionPeriod,
      settings: billingSettings,
      openingStartDate,
      correctionCategoryId: correctionCategory?.id ?? 0,
      idempotencyKey: correctionIdempotencyKey
    });
    if (!parsed.ok) {
      setActionError(parsed.error);
      return;
    }
    if (!window.confirm(`Catat koreksi saldo ${formatRupiah(parsed.payload.amountSen)} pada ${correctionForm.direction === 'increase' ? 'pemasukan' : 'pengeluaran'} akun ini?\n\nTransaksi dibuat pada tanggal koreksi hari ini. Nominal saldo awal yang terkunci tidak berubah.`)) {
      return;
    }

    setCorrectionPending(true);
    try {
      const created = await api<CashTransactionEntry>('/api/cash-transactions', {
        method: 'POST',
        body: JSON.stringify(parsed.payload)
      });
      setCorrectionIdempotencyKey(newIdempotencyKey());
      setCorrectionForm(emptyCorrectionForm);
      setMessage(`Koreksi saldo tersimpan sebagai transaksi #${created.id} pada ${created.txDate}.`);
      if (period !== correctionPeriod) {
        setPeriod(correctionPeriod);
      } else {
        refreshPeriod();
      }
    } catch (caught) {
      setActionError(cashErrorMessage(caught, 'Koreksi saldo tidak dapat disimpan.'));
    } finally {
      setCorrectionPending(false);
    }
  }

  const accountName = (accountId: string) => accounts.find((account) => account.id === accountId)?.name ?? accountId;
  const categoryName = (categoryId: number | null) => categories.find((category) => category.id === categoryId)?.name ?? 'Tanpa kategori';
  const isCorrectionCategory = (category: ExpenseCategory) => category.name.localeCompare('Koreksi saldo', 'id-ID', { sensitivity: 'accent' }) === 0;
  const normalCategories = categories.filter((category) => !isCorrectionCategory(category));
  const reversalByOriginalId = new Map(
    transactions.filter((transaction) => transaction.reversesTxId !== null)
      .map((transaction) => [transaction.reversesTxId, transaction] as const)
  );
  const correctionPeriodToday = bookMonth(todayString(), billingSettings);
  const correctionPeriodBounds = cashBookPeriod(correctionPeriodToday, billingSettings);

  if (loading) {
    return <section className="page-section"><p className="loading">Memuat buku kas…</p></section>;
  }

  if (bootError && !opening) {
    return (
      <section className="page-section">
        <div className="empty-panel">
          <span className="ledger-lines" aria-hidden="true" />
          <h1>Kas tidak dapat dimuat</h1>
          <p className="form-error" role="alert">{bootError}</p>
          <div className="button-row">
            <button className="quiet-button" type="button" onClick={() => void loadBootstrap()}>Coba lagi</button>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className="page-section cash-page" aria-labelledby="cash-title">
      <header className="page-heading">
        <p className="eyebrow">Kas</p>
        <h1 id="cash-title">Transaksi kas dua akun</h1>
        <p>Catat pengeluaran, pemasukan lain, dan pindah dana. Semua koreksi dibuat sebagai reversal bertanggal hari ini, bukan penghapusan.</p>
      </header>

      {opening?.status === 'unconfigured' ? (
        <div className="empty-panel">
          <span className="ledger-lines" aria-hidden="true" />
          <h2>Saldo awal kas belum ditetapkan</h2>
          <p>Form Kas dan Laporan dikunci agar tidak menampilkan saldo Rp0 yang belum tentu benar. Tetapkan bulan buku pertama serta saldo Rekening BCA dan Cash di Pengaturan.</p>
          <div className="button-row">
            <button className="primary-button" type="button" onClick={onOpenSettings}>Buka Pengaturan</button>
          </div>
        </div>
      ) : (
        <>
          <section className="panel cash-period-panel" aria-labelledby="period-title">
            <div className="cash-period-controls">
              <div className="field">
                <label htmlFor="cash_period">Periode buku</label>
                <input id="cash_period" type="month" required value={period} min={opening?.month ?? undefined} onChange={(event) => changePeriod(event.target.value)} />
              </div>
              <div className="period-copy">
                <h2 id="period-title">{formatMonth(period)}</h2>
                {cashBook?.status === 'confirmed' && (
                  <p className="field-help">Batas buku: <strong>{formatDate(cashBook.startDate)}–{formatDate(cashBook.endDate)}</strong>. Tanggal setelah cutoff masuk bulan berikutnya.</p>
                )}
              </div>
            </div>
            {periodError && (
              <div>
                <p className="form-error" role="alert">{periodError}</p>
                <div className="button-row"><button className="quiet-button" type="button" onClick={refreshPeriod}>Muat ulang periode</button></div>
              </div>
            )}
          </section>

          {periodLoading ? (
            <p className="loading">Memuat transaksi dan saldo periode…</p>
          ) : cashBook?.status === 'before_opening' ? (
            <div className="empty-panel">
              <span className="ledger-lines" aria-hidden="true" />
              <h2>Periode sebelum pembukuan kas</h2>
              <p>{cashBook.message}. Pilih periode {formatMonth(cashBook.openingMonth)} atau setelahnya.</p>
            </div>
          ) : cashBook?.status === 'confirmed' ? (
            <>
              <section className="cash-balance-grid" aria-label="Saldo per akun">
                {cashBook.accounts.map((account) => (
                  <article className="cash-balance-card" key={account.accountId}>
                    <span>{accountName(account.accountId)}</span>
                    <strong>{formatRupiah(account.closingBalanceSen)}</strong>
                    <dl>
                      <div><dt>Awal</dt><dd>{formatRupiah(account.openingBalanceSen)}</dd></div>
                      <div><dt>Masuk</dt><dd>{formatRupiah(account.incomeSen)}</dd></div>
                      <div><dt>Keluar</dt><dd>{formatRupiah(account.expenseSen)}</dd></div>
                      <div><dt>Pindah</dt><dd>{formatRupiah(account.transferInSen - account.transferOutSen)}</dd></div>
                    </dl>
                  </article>
                ))}
                <article className="cash-balance-card total">
                  <span>Total saldo</span>
                  <strong>{formatRupiah(cashBook.totalClosingBalanceSen)}</strong>
                  <p className="field-help">Dihitung dari saldo awal dan seluruh mutasi sampai akhir periode.</p>
                </article>
              </section>

              <div className="cash-layout">
                {!readOnly && (
                <div className="cash-forms">
                  <section className="panel" aria-labelledby="cash-form-title">
                    <h2 id="cash-form-title">Catat transaksi</h2>
                    <form className="settings-form" onSubmit={submitTransaction}>
                      <div className="field">
                        <label htmlFor="cash_kind">Jenis transaksi</label>
                        <select id="cash_kind" value={txForm.kind} onChange={(event) => updateTxForm('kind', event.target.value)} required>
                          <option value="expense">Pengeluaran</option>
                          <option value="other_income">Pemasukan lain</option>
                          <option value="transfer">Pindah dana</option>
                        </select>
                      </div>

                      <div className="field-grid two">
                        <div className="field">
                          <label htmlFor="cash_tx_date">Tanggal</label>
                          <input
                            id="cash_tx_date"
                            type="date"
                            min={openingStartDate ?? undefined}
                            max={cashBook.endDate}
                            value={txForm.txDate}
                            onChange={(event) => updateTxForm('txDate', event.target.value)}
                            required
                          />
                          <p className="field-help">Harus berada dalam {formatDate(cashBook.startDate)}–{formatDate(cashBook.endDate)}.</p>
                        </div>
                        <div className="field">
                          <label htmlFor="cash_amount">Nominal (Rp)</label>
                          <input id="cash_amount" inputMode="decimal" value={txForm.amountRupiah} onChange={(event) => updateTxForm('amountRupiah', event.target.value)} placeholder="150.000" required />
                        </div>
                      </div>

                      <div className="field-grid two">
                        <div className="field">
                          <label htmlFor="cash_account">{txForm.kind === 'transfer' ? 'Dari akun' : 'Akun'}</label>
                          <select id="cash_account" value={txForm.accountId} onChange={(event) => updateTxForm('accountId', event.target.value)} required>
                            <option value="">Pilih akun</option>
                            {accounts.map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}
                          </select>
                        </div>
                        {txForm.kind === 'transfer' && (
                          <div className="field">
                            <label htmlFor="cash_transfer_to">Ke akun</label>
                            <select id="cash_transfer_to" value={txForm.transferToAccountId} onChange={(event) => updateTxForm('transferToAccountId', event.target.value)} required>
                              <option value="">Pilih akun tujuan</option>
                              {accounts.map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}
                            </select>
                          </div>
                        )}
                      </div>

                      {txForm.kind === 'expense' && (
                        <div className="field">
                          <label htmlFor="cash_category">Kategori</label>
                          <select id="cash_category" value={txForm.categoryId} onChange={(event) => updateTxForm('categoryId', event.target.value)} required>
                            <option value="">Pilih kategori</option>
                            {normalCategories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
                          </select>
                          <div className="category-add-row">
                            <input
                              aria-label="Nama kategori baru"
                              placeholder="Kategori baru"
                              value={newCategoryName}
                              onChange={(event) => setNewCategoryName(event.target.value)}
                              onKeyDown={(event) => {
                                if (event.key === 'Enter') {
                                  event.preventDefault();
                                  void addCategory();
                                }
                              }}
                            />
                            <button className="quiet-button" type="button" disabled={categoryPending} onClick={() => void addCategory()}>
                              {categoryPending ? 'Menambah…' : 'Tambah kategori'}
                            </button>
                          </div>
                          {categoryError && <p className="form-error" role="alert">{categoryError}</p>}
                        </div>
                      )}

                      <div className="field">
                        <label htmlFor="cash_description">Keterangan</label>
                        <input id="cash_description" maxLength={240} value={txForm.description} onChange={(event) => updateTxForm('description', event.target.value)} required />
                      </div>

                      {txForm.kind === 'expense' && (
                        <div className="field receipt-field">
                          <label htmlFor="cash_receipt">Foto nota (opsional)</label>
                          <input key={receiptInputKey} id="cash_receipt" type="file" accept="image/jpeg,image/png" onChange={(event) => void handleReceiptSelection(event)} />
                          <p className="field-help">Foto dikompresi menjadi JPEG maksimal 1600px dan 2 MB sebelum diunggah.</p>
                          {receiptProcessing && <p className="loading">Mengompresi foto…</p>}
                          {receiptError && <p className="form-error" role="alert">{receiptError}</p>}
                          {receipt && (
                            <div className="receipt-preview">
                              <img src={receipt.previewUrl} alt="Pratinjau foto nota" />
                              <span>Ukuran akhir {(receipt.size / 1024).toFixed(0)} KB</span>
                            </div>
                          )}
                        </div>
                      )}

                      <button className="primary-button" type="submit" disabled={submitPending || receiptProcessing}>
                        {submitPending ? 'Menyimpan…' : 'Simpan transaksi'}
                      </button>
                    </form>

                    {failedReceiptUpload && (
                      <div className="receipt-upload-failure" role="alert">
                        <strong>Foto transaksi #{failedReceiptUpload.transactionId} belum terunggah.</strong>
                        <p>{failedReceiptUpload.message} Transaksi tidak akan dibuat ulang; unggah ulang foto pada ID yang sama.</p>
                        <div className="receipt-preview compact">
                          <img src={failedReceiptUpload.receipt.previewUrl} alt="Pratinjau foto nota yang belum terunggah" />
                        </div>
                        <button className="quiet-button" type="button" disabled={receiptRetryPending} onClick={() => void retryFailedReceipt()}>
                          {receiptRetryPending ? 'Mengunggah…' : 'Coba unggah foto lagi'}
                        </button>
                      </div>
                    )}
                  </section>

                  <section className="panel" aria-labelledby="correction-title">
                    <h2 id="correction-title">Koreksi saldo</h2>
                    <p className="field-help">
                      Gunakan hanya untuk selisih hitung kas atau penyesuaian saldo awal. Transaksi dibuat pada hari koreksi ({formatDate(todayString())}, periode {formatMonth(correctionPeriodToday)}), sehingga bulan asal laporan tidak berubah.
                    </p>
                    <form className="settings-form" onSubmit={submitCorrection}>
                      <div className="field-grid two">
                        <div className="field">
                          <label htmlFor="correction_direction">Arah koreksi</label>
                          <select id="correction_direction" value={correctionForm.direction} onChange={(event) => updateCorrectionForm('direction', event.target.value)} required>
                            <option value="increase">Tambah saldo</option>
                            <option value="decrease">Kurangi saldo</option>
                          </select>
                        </div>
                        <div className="field">
                          <label htmlFor="correction_account">Akun</label>
                          <select id="correction_account" value={correctionForm.accountId} onChange={(event) => updateCorrectionForm('accountId', event.target.value)} required>
                            <option value="">Pilih akun</option>
                            {accounts.map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}
                          </select>
                        </div>
                      </div>
                      <div className="field">
                        <label htmlFor="correction_amount">Nominal koreksi (Rp)</label>
                        <input id="correction_amount" inputMode="decimal" value={correctionForm.amountRupiah} onChange={(event) => updateCorrectionForm('amountRupiah', event.target.value)} required />
                      </div>
                      <div className="field">
                        <label htmlFor="correction_note">Catatan tambahan (opsional)</label>
                        <input id="correction_note" maxLength={210} value={correctionForm.note} onChange={(event) => updateCorrectionForm('note', event.target.value)} placeholder="Contoh: selisih hitung tunai" />
                      </div>
                      <p className="field-help">Batas periode koreksi hari ini: {formatDate(correctionPeriodBounds.startDate)}–{formatDate(correctionPeriodBounds.endDate)}. Nominal saldo awal tidak dapat diedit kembali.</p>
                      <button className="primary-button" type="submit" disabled={correctionPending}>
                        {correctionPending ? 'Menyimpan…' : 'Catat koreksi saldo'}
                      </button>
                    </form>
                  </section>
                </div>
                )}

                <section className="panel cash-list-panel" aria-labelledby="cash-list-title">
                  <h2 id="cash-list-title">Daftar transaksi {formatMonth(period)}</h2>
                  {transactions.length === 0 ? (
                    <p className="field-help">Belum ada transaksi kas pada periode ini.</p>
                  ) : (
                    <div className="cash-transaction-list">
                      {transactions.map((transaction) => {
                        const reversalInList = reversalByOriginalId.get(transaction.id);
                        const reversed = transaction.reversedByTxId !== null;
                        const isReversal = transaction.entryKind === 'reversal';
                        return (
                          <article className={`cash-transaction-card ${isReversal ? 'is-reversal' : ''}`} key={transaction.id}>
                            <header>
                              <div>
                                <strong>{kindLabel(transaction.kind)}</strong>
                                <span>{formatDate(transaction.txDate)} · {transaction.description}</span>
                              </div>
                              <div className="cash-amount-block">
                                <strong className={transaction.amountSen < 0 ? 'negative-amount' : ''}>{formatRupiah(transaction.amountSen)}</strong>
                                <span className={`status-pill ${isReversal || reversed ? 'payment-status-reversal' : 'payment-status-normal'}`}>
                                  {isReversal ? 'Reversal' : reversed ? 'Dikoreksi' : 'Tercatat'}
                                </span>
                              </div>
                            </header>
                            <dl className="household-facts payment-facts">
                              <div><dt>Akun</dt><dd>{accountName(transaction.accountId)}</dd></div>
                              {transaction.kind === 'transfer' && <div><dt>Tujuan</dt><dd>{transaction.transferToAccountId ? accountName(transaction.transferToAccountId) : '-'}</dd></div>}
                              {transaction.kind === 'expense' && <div><dt>Kategori</dt><dd>{categoryName(transaction.categoryId)}</dd></div>}
                              <div><dt>Dicatat</dt><dd>{formatDateTime(transaction.createdAt)}</dd></div>
                            </dl>
                            <div className="transaction-notes">
                              {isReversal && <p>Membalikkan transaksi asal #{transaction.reversesTxId}.</p>}
                              {reversed && <p>Dikoreksi oleh entri reversal #{transaction.reversedByTxId}{reversalInList ? ` tanggal ${formatDate(reversalInList.txDate)}` : ''}.</p>}
                              {transaction.hasReceipt && <a href={`/api/cash-transactions/${transaction.id}/receipt`} target="_blank" rel="noreferrer">Lihat foto nota</a>}
                            </div>
                            {!readOnly && !isReversal && !reversed && (
                              <div className="button-row card-actions cash-card-actions">
                                <button className="danger-button" type="button" disabled={reversalPendingId === transaction.id} onClick={() => void reverseTransaction(transaction)}>
                                  {reversalPendingId === transaction.id ? 'Memproses…' : 'Koreksi transaksi'}
                                </button>
                              </div>
                            )}
                          </article>
                        );
                      })}
                    </div>
                  )}
                </section>
              </div>
            </>
          ) : (
            <p className="loading">Menyiapkan buku kas…</p>
          )}
        </>
      )}

      {actionError && <p className="form-error" role="alert">{actionError}</p>}
      {message && <p className="form-success" role="status">{message}</p>}
    </section>
  );
}
