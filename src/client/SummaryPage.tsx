import { useEffect, useRef, useState } from 'react';
import { api, ApiError, type CashSummary, type DuesSummary, type Household, type Settings } from './api';
import {
  arrearsBarPercent,
  cashBarHeightPercent,
  cashChartMaxSen,
  cashDayAriaLabel,
  expenseSharePercent,
  filterHouseholdsByLabel,
  formatDateLong,
  formatDateShort,
  formatMonthLong,
  signedRupiah,
  summaryBilledTitle,
  summaryCoverageCaption,
  summaryCoveragePercent,
  summaryCoverageText,
  summaryProgressCaption,
  summaryRunningStatus
} from './summary-page';
import { bookMonth, formatRupiah } from '../shared/domain.js';

function todayString(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function cashErrorText(caught: unknown): string {
  if (caught instanceof ApiError) {
    if (caught.message === 'INVALID_AS_OF_DATE') {
      return 'Tanggal posisi berada di luar periode buku atau di masa depan.';
    }
    if (caught.message === 'FUTURE_PERIOD') {
      return 'Periode buku masa depan belum dapat dilihat.';
    }
    return caught.message;
  }
  return 'Saldo kas tidak dapat dimuat.';
}

export default function SummaryPage({
  onOpenHouseholds,
  onOpenHousehold,
  onOpenPayments,
  onOpenArrears,
  onOpenCash,
  onOpenReport,
  onOpenSettings
}: {
  onOpenHouseholds: () => void;
  onOpenHousehold: (householdId: number) => void;
  onOpenPayments: () => void;
  onOpenArrears: () => void;
  onOpenCash: (month: string) => void;
  onOpenReport: (month: string) => void;
  onOpenSettings: () => void;
}) {
  const [date, setDate] = useState(todayString);
  const [result, setResult] = useState<DuesSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadToken, setReloadToken] = useState(0);
  const requestSequence = useRef(0);

  const [settings, setSettings] = useState<Settings | null>(null);
  const [cash, setCash] = useState<CashSummary | null>(null);
  const [cashLoading, setCashLoading] = useState(true);
  const [cashError, setCashError] = useState('');
  const [cashReloadToken, setCashReloadToken] = useState(0);
  const cashRequestSequence = useRef(0);

  const [searchQuery, setSearchQuery] = useState('');
  const [householdRows, setHouseholdRows] = useState<Household[] | null>(null);
  const householdRequestSequence = useRef(0);

  useEffect(() => {
    api<Settings>('/api/settings')
      .then(setSettings)
      .catch(() => setSettings(null));
  }, []);

  useEffect(() => {
    const sequence = ++requestSequence.current;
    if (!date) {
      setResult(null);
      setLoading(false);
      setError('Tanggal posisi wajib diisi.');
      return;
    }

    setLoading(true);
    setError('');
    void api<DuesSummary>(`/api/summary/dues?date=${encodeURIComponent(date)}`)
      .then((response) => {
        if (requestSequence.current === sequence) {
          setResult(response);
          setLoading(false);
        }
      })
      .catch((caught) => {
        if (requestSequence.current === sequence) {
          setResult(null);
          setError(caught instanceof ApiError ? caught.message : 'Ringkasan iuran tidak dapat dimuat.');
          setLoading(false);
        }
      });
  }, [date, reloadToken]);

  const cashMonth = date
    ? bookMonth(date, settings
      ? { billingOpenDay: settings.billing_open_day, bookCutoffDay: settings.book_cutoff_day }
      : { billingOpenDay: 25, bookCutoffDay: 24 })
    : '';

  useEffect(() => {
    const sequence = ++cashRequestSequence.current;
    if (!cashMonth) {
      setCash(null);
      setCashLoading(false);
      setCashError('Tanggal posisi wajib diisi.');
      return;
    }

    setCashLoading(true);
    setCashError('');
    const query = `/api/summary/cash?month=${encodeURIComponent(cashMonth)}&asOfDate=${encodeURIComponent(date)}`;
    void api<CashSummary>(query)
      .then((response) => {
        if (cashRequestSequence.current === sequence) {
          setCash(response);
          setCashLoading(false);
        }
      })
      .catch((caught) => {
        if (cashRequestSequence.current === sequence) {
          setCash(null);
          setCashError(cashErrorText(caught));
          setCashLoading(false);
        }
      });
  }, [cashMonth, date, cashReloadToken]);

  useEffect(() => {
    const sequence = ++householdRequestSequence.current;
    if (searchQuery.trim() === '') {
      setHouseholdRows(null);
      return;
    }
    void api<Household[]>('/api/households')
      .then((response) => {
        if (householdRequestSequence.current === sequence) {
          setHouseholdRows(response);
        }
      })
      .catch(() => {
        if (householdRequestSequence.current === sequence) {
          setHouseholdRows([]);
        }
      });
  }, [searchQuery]);

  const hasHouseholds = (result?.household_count ?? 0) > 0;
  const largestArrearsSen = Math.max(0, ...(result?.top_arrears.map((row) => row.total_amount_sen) ?? [0]));
  const coverageWidth = result && result.billed_count > 0 ? Math.round(result.coverage_ratio * 100) : 0;
  const searchActive = searchQuery.trim() !== '';
  const searchResults = searchActive && householdRows ? filterHouseholdsByLabel(householdRows, searchQuery) : [];

  return (
    <section className="page-section summary-page" aria-labelledby="summary-title">
      <div className="summary-toolbar">
        <div className="summary-heading">
          <p className="eyebrow">Ringkasan kas</p>
          <h1 id="summary-title">Iuran dan tunggakan</h1>
          <p>Posisi data mengikuti Tanggal posisi. Nominal iuran tidak memakai tanda arah.</p>
        </div>
        <div className="summary-toolbar-actions">
          <div className="summary-date-field">
            <label htmlFor="summary-search">Cari kavling</label>
            <input
              id="summary-search"
              type="search"
              value={searchQuery}
              placeholder="Nomor kavling"
              onChange={(event) => setSearchQuery(event.target.value)}
            />
          </div>
          <div className="summary-date-field">
            <label htmlFor="summary-date">Tanggal posisi</label>
            <input
              id="summary-date"
              type="date"
              value={date}
              onChange={(event) => setDate(event.target.value)}
            />
          </div>
          {hasHouseholds && (
            <button className="summary-primary-action" type="button" onClick={onOpenPayments}>
              + Catat pembayaran
            </button>
          )}
        </div>
      </div>

      {searchActive && (
        <div className="summary-panel summary-search-panel" aria-live="polite">
          <h2>Hasil pencarian kavling</h2>
          {householdRows === null ? (
            <p className="summary-caption">Mencari kavling…</p>
          ) : searchResults.length === 0 ? (
            <p className="summary-caption">Tidak ada kavling yang cocok dengan “{searchQuery.trim()}”.</p>
          ) : (
            <ol className="summary-search-list">
              {searchResults.map((row) => (
                <li key={row.id}>
                  <button type="button" className="summary-search-result" onClick={() => onOpenHousehold(row.id)}>
                    Kavling {row.label}
                  </button>
                </li>
              ))}
            </ol>
          )}
        </div>
      )}

      {cashLoading && (
        <div className="summary-panel summary-loading" role="status">
          <span className="summary-loading-bar wide" aria-hidden="true" />
          <span className="summary-loading-bar" aria-hidden="true" />
          <p>Memuat saldo kas…</p>
        </div>
      )}

      {!cashLoading && cashError && (
        <div className="summary-panel summary-error" role="alert">
          <h2>Saldo kas tidak bisa dimuat</h2>
          <p>{cashError}</p>
          <button className="summary-text-action" type="button" onClick={() => setCashReloadToken((current) => current + 1)}>
            Muat ulang saldo
          </button>
        </div>
      )}

      {!cashLoading && !cashError && cash?.status === 'unconfigured' && (
        <div className="summary-panel summary-empty">
          <h2>{cash.message}</h2>
          <p>Modul kas tidak menampilkan saldo sebelum saldo awal dikonfirmasi.</p>
          <button className="summary-primary-action" type="button" onClick={onOpenSettings}>
            Buka Pengaturan
          </button>
        </div>
      )}

      {!cashLoading && !cashError && cash?.status === 'before_opening' && (
        <div className="summary-panel summary-empty">
          <h2>{cash.message}</h2>
          <p>Periode ini berada sebelum awal pembukuan kas.</p>
        </div>
      )}

      <div className="summary-layout">
        <div className="summary-main">
          {!cashLoading && !cashError && cash?.status === 'ready' && (
            <CashBalancePanel cash={cash} onOpenCash={onOpenCash} onOpenReport={onOpenReport} />
          )}

          {loading && (
            <div className="summary-panel summary-loading" role="status">
              <span className="summary-loading-bar wide" aria-hidden="true" />
              <span className="summary-loading-bar" aria-hidden="true" />
              <p>Memuat iuran dan tunggakan…</p>
            </div>
          )}

          {!loading && error && (
            <div className="summary-panel summary-error" role="alert">
              <h2>Ringkasan iuran tidak bisa dimuat</h2>
              <p>{error}</p>
              <button className="summary-text-action" type="button" onClick={() => setReloadToken((current) => current + 1)}>
                Muat ulang iuran
              </button>
            </div>
          )}

          {!loading && !error && result && result.household_count === 0 && (
            <div className="summary-panel summary-empty">
              <h2>Tambahkan rumah untuk mulai menghitung iuran.</h2>
              <p>Ringkasan akan menampilkan progres lunas, tagihan berjalan, dan tunggakan setelah ada data kavling.</p>
              <button className="summary-primary-action" type="button" onClick={onOpenHouseholds}>
                Buka Rumah
              </button>
            </div>
          )}

          {!loading && !error && result && result.household_count > 0 && (
            <div className="summary-content">
              <div className="summary-main-grid">
                <article className="summary-panel summary-progress-panel" aria-labelledby="summary-billed-title">
                  <header className="summary-panel-header">
                    <div>
                      <h2 id="summary-billed-title">{summaryBilledTitle(result)}</h2>
                      <p>
                        {result.cycle_status === 'open' ? 'Tagihan berjalan' : result.cycle_status === 'due_passed' ? 'Lewat jatuh tempo' : 'Belum ada siklus'}
                        {result.due_date ? ` · Jatuh tempo ${formatDateShort(result.due_date)}` : ''}
                      </p>
                    </div>
                  </header>

                  {result.billed_count === 0 ? (
                    <div className="summary-empty-copy">
                      <strong>Belum ada kavling yang ditagih</strong>
                      <p>Kavling yang mulai ditagih pada masa depan tidak masuk hitungan bulan ini.</p>
                    </div>
                  ) : (
                    <>
                      <div className="summary-progress-figures">
                        <div>
                          <span>Kavling lunas</span>
                          <strong>{result.paid_count} dari {result.billed_count}</strong>
                        </div>
                        <div>
                          <span>Tagihan berjalan belum lunas</span>
                          {result.cycle_status === 'open' ? (
                            <strong>{formatRupiah(result.running_amount_sen)}</strong>
                          ) : (
                            <strong className="summary-cycle-passed">{summaryRunningStatus(result)}</strong>
                          )}
                        </div>
                      </div>
                      <div
                        className="summary-progress-track"
                        role="img"
                        aria-label={summaryCoverageText(result)}
                      >
                        <span style={{ width: `${coverageWidth}%` }} />
                      </div>
                      <p className="summary-caption">{summaryProgressCaption(result)}</p>
                    </>
                  )}
                </article>

                <article className="summary-panel summary-arrears-panel" aria-labelledby="summary-arrears-title">
                  <header className="summary-panel-header">
                    <div>
                      <h2 id="summary-arrears-title">Tunggakan lewat jatuh tempo</h2>
                      <p>{result.arrears_households > 0 ? `${result.arrears_households} kavling menunggak. Diurutkan dari nominal terbesar.` : 'Tidak ada tunggakan aktif.'}</p>
                    </div>
                  </header>
                  <strong className="summary-arrears-total">{formatRupiah(result.arrears_amount_sen)}</strong>
                  <button className="summary-text-action" type="button" onClick={onOpenArrears}>
                    Lihat daftar tagihan <span aria-hidden="true">›</span>
                  </button>
                </article>
              </div>

            </div>
          )}
        </div>

        {!cashLoading && !cashError && cash?.status === 'ready' && (
          <div className="summary-side">
            <div className="summary-account-cards">
              {cash.accounts.map((account) => (
                <article
                  key={account.accountId}
                  className={account.accountId === 'bca' ? 'summary-account-card bca' : 'summary-account-card'}
                  aria-label={`${account.label} ${formatRupiah(account.closingBalanceSen)}`}
                >
                  <span className="summary-account-label">{account.label}</span>
                  <strong className="summary-account-balance">{formatRupiah(account.closingBalanceSen)}</strong>
                  <span className="summary-account-meta">Saldo awal {formatRupiah(account.openingBalanceSen)}</span>
                </article>
              ))}
            </div>

            <div className="summary-quick-actions" role="group" aria-label="Aksi cepat">
              <button type="button" onClick={onOpenPayments}>Catat pembayaran</button>
              <button type="button" onClick={onOpenArrears}>Tagihan</button>
              <button type="button" onClick={() => onOpenCash(cash.period.month)}>Buku kas</button>
            </div>

            <article className="summary-panel summary-recent-panel" aria-labelledby="summary-recent-title">
              <header className="summary-panel-header">
                <div>
                  <h2 id="summary-recent-title">Transaksi terakhir</h2>
                  <p>Maksimal enam entri kas terbaru periode ini</p>
                </div>
              </header>
              {cash.recentTransactions.length === 0 ? (
                <div className="summary-empty-copy compact">
                  <strong>Belum ada transaksi</strong>
                  <p>Belum ada transaksi pada periode ini.</p>
                </div>
              ) : (
                <ol className="summary-recent-list">
                  {cash.recentTransactions.map((entry) => (
                    <li key={entry.id}>
                      <div className="summary-recent-row">
                        <span className="summary-recent-description">{entry.safeDescription}</span>
                        <strong className="summary-recent-amount">{signedRupiah(entry.amountSen)}</strong>
                      </div>
                      <div className="summary-recent-meta">
                        <span>{formatDateShort(entry.date)}</span>
                        <span>{entry.accountIds.map((id) => id === 'bca' ? 'Rekening BCA' : 'Cash').join(' → ')}</span>
                      </div>
                    </li>
                  ))}
                </ol>
              )}
              <button className="summary-text-action" type="button" onClick={() => onOpenCash(cash.period.month)}>
                Lihat buku kas <span aria-hidden="true">›</span>
              </button>
            </article>
          </div>
        )}

        {!loading && !error && result && result.household_count > 0 && (
              <div className="summary-secondary-grid">
                {!cashLoading && !cashError && cash?.status === 'ready' && (
                  <article className="summary-panel summary-expense-panel" aria-labelledby="summary-expense-title">
                    <header className="summary-panel-header">
                      <div>
                        <h2 id="summary-expense-title">Rincian pengeluaran</h2>
                        <p>Periode {formatMonthLong(cash.period.month)}</p>
                      </div>
                    </header>
                    {cash.expensesByCategory.length === 0 ? (
                      <div className="summary-empty-copy compact">
                        <strong>Rp0</strong>
                        <p>Belum ada pengeluaran pada periode ini.</p>
                      </div>
                    ) : (
                      <ol className="summary-expense-list">
                        {cash.expensesByCategory.map((row) => (
                          <li key={row.categoryId ?? 'lainnya'}>
                            <div className="summary-top-row">
                              <span>{row.label}</span>
                              <span className="summary-top-amount">{formatRupiah(row.amountSen)}</span>
                            </div>
                            <div className="summary-top-meta">
                              <span className="summary-expense-bar" aria-hidden="true">
                                <span style={{ width: `${expenseSharePercent(row.amountSen, cash.totals.expenseSen)}%` }} />
                              </span>
                              <span>{cash.totals.expenseSen > 0 && row.amountSen > 0 ? `${Math.round((row.amountSen / cash.totals.expenseSen) * 100)}%` : '—'}</span>
                            </div>
                          </li>
                        ))}
                      </ol>
                    )}
                  </article>
                )}

                <article className="summary-panel summary-coverage-panel" aria-labelledby="summary-coverage-title">
                  <header className="summary-panel-header">
                    <div>
                      <h2 id="summary-coverage-title">Cakupan iuran</h2>
                      <p>{result.billed_month ? `Iuran ${formatMonthLong(result.billed_month)}` : 'Belum ada siklus iuran'}</p>
                    </div>
                  </header>
                  <div className="summary-coverage-visual">
                    <svg viewBox="0 0 120 72" aria-hidden="true" focusable="false">
                      <path className="summary-coverage-base" d="M 12 62 A 48 48 0 0 1 108 62" />
                      <path
                        className="summary-coverage-value"
                        d="M 12 62 A 48 48 0 0 1 108 62"
                        pathLength={100}
                        strokeDasharray={`${result.billed_count === 0 ? 0 : Math.round(result.coverage_ratio * 100)} 100`}
                      />
                    </svg>
                    <strong>{summaryCoveragePercent(result)}</strong>
                  </div>
                  <p className="summary-caption">{summaryCoverageCaption(result)}</p>
                </article>

                <article className="summary-panel summary-top-panel" aria-labelledby="summary-top-title">
                  <header className="summary-panel-header">
                    <div>
                      <h2 id="summary-top-title">Tunggakan terbesar</h2>
                      <p>Tiga kavling dengan nominal tertinggi</p>
                    </div>
                  </header>
                  {result.top_arrears.length === 0 ? (
                    <div className="summary-empty-copy compact">
                      <strong>Rp0</strong>
                      <p>Tidak ada tunggakan aktif.</p>
                    </div>
                  ) : (
                    <ol className="summary-top-list">
                      {result.top_arrears.map((row) => (
                        <li key={row.household_id}>
                          <div className="summary-top-row">
                            <span>Kavling {row.label}</span>
                            <span className="summary-top-amount">{formatRupiah(row.total_amount_sen)}</span>
                          </div>
                          <div className="summary-top-meta">
                            <span className="summary-top-bar" aria-hidden="true">
                              <span style={{ width: `${arrearsBarPercent(row.total_amount_sen, largestArrearsSen)}%` }} />
                            </span>
                            <span>{row.arrears_months} bulan</span>
                          </div>
                        </li>
                      ))}
                    </ol>
                  )}
                </article>
              </div>
        )}
      </div>
    </section>
  );
}

function CashBalancePanel({
  cash,
  onOpenCash,
  onOpenReport
}: {
  cash: Extract<CashSummary, { status: 'ready' }>;
  onOpenCash: (month: string) => void;
  onOpenReport: (month: string) => void;
}) {
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const maxSen = cashChartMaxSen(cash.daily);
  const selected = selectedDate ? cash.daily.find((bucket) => bucket.date === selectedDate) ?? null : null;

  return (
    <article className="summary-panel summary-cash-panel" aria-labelledby="summary-cash-title">
      <header className="summary-panel-header">
        <div>
          <h2 id="summary-cash-title">Saldo kas RT</h2>
          <p>
            {formatDateShort(cash.period.startDate)}–{formatDateShort(cash.period.endDate)} · Posisi {formatDateLong(cash.asOfDate)} · Diperbarui {new Intl.DateTimeFormat('id-ID', { hour: '2-digit', minute: '2-digit' }).format(new Date(cash.generatedAt))}
          </p>
        </div>
        <div className="summary-cash-actions">
          <button className="summary-text-action" type="button" onClick={() => onOpenCash(cash.period.month)}>
            Lihat buku kas
          </button>
          <button className="summary-text-action" type="button" onClick={() => onOpenReport(cash.period.month)}>
            Laporan kas
          </button>
        </div>
      </header>

      <div className="summary-cash-body">
        <div className="summary-chart" role="group" aria-label="Grafik arus kas harian">
          <div className="summary-chart-bars">
            {cash.daily.map((bucket) => {
              const incomeHeight = cashBarHeightPercent(bucket.incomeSen ?? 0, maxSen);
              const expenseHeight = cashBarHeightPercent(bucket.expenseSen ?? 0, maxSen);
              return (
                <button
                  key={bucket.date}
                  type="button"
                  className={`summary-chart-day${bucket.state === 'not_yet' ? ' not-yet' : ''}${selectedDate === bucket.date ? ' selected' : ''}`}
                  title={cashDayAriaLabel(bucket)}
                  aria-label={cashDayAriaLabel(bucket)}
                  aria-pressed={selectedDate === bucket.date}
                  onClick={() => setSelectedDate((current) => current === bucket.date ? null : bucket.date)}
                >
                  <span className="summary-chart-half up" aria-hidden="true">
                    {bucket.state === 'observed' && (bucket.incomeSen ?? 0) !== 0 && (
                      <span
                        className={`summary-chart-bar income${(bucket.incomeSen ?? 0) < 0 ? ' negative' : ''}`}
                        style={{ height: `${incomeHeight}%` }}
                      />
                    )}
                  </span>
                  <span className="summary-chart-half down" aria-hidden="true">
                    {bucket.state === 'observed' && (bucket.expenseSen ?? 0) !== 0 && (
                      <span
                        className="summary-chart-bar expense"
                        style={{ height: `${expenseHeight}%` }}
                      />
                    )}
                    {bucket.state === 'observed' && (bucket.incomeSen ?? 0) < 0 && (
                      <span
                        className="summary-chart-bar income negative"
                        style={{ height: `${incomeHeight}%` }}
                      />
                    )}
                  </span>
                </button>
              );
            })}
          </div>
          <div className="summary-chart-legend">
            <span>Masuk</span>
            <span>Keluar</span>
            {selected && (
              <span className="summary-chart-selection">
                {formatDateLong(selected.date)}: {selected.state === 'not_yet'
                  ? 'belum terjadi'
                  : `masuk ${formatRupiah(selected.incomeSen ?? 0)}, keluar ${formatRupiah(selected.expenseSen ?? 0)}`}
              </span>
            )}
          </div>
          <details className="summary-chart-details">
            <summary>Rincian grafik</summary>
            <table>
              <thead>
                <tr>
                  <th scope="col">Tanggal</th>
                  <th scope="col">Masuk</th>
                  <th scope="col">Keluar</th>
                </tr>
              </thead>
              <tbody>
                {cash.daily.map((bucket) => (
                  <tr key={bucket.date}>
                    <th scope="row">{formatDateShort(bucket.date)}</th>
                    {bucket.state === 'not_yet' ? (
                      <td colSpan={2}>Belum terjadi</td>
                    ) : (
                      <>
                        <td>{formatRupiah(bucket.incomeSen ?? 0)}</td>
                        <td>{formatRupiah(bucket.expenseSen ?? 0)}</td>
                      </>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        </div>

        <div className="summary-cash-metrics">
          <div className="summary-cash-closing">
            <span>Saldo kas</span>
            <strong>{formatRupiah(cash.totals.closingBalanceSen)}</strong>
          </div>
          <div>
            <span>Masuk</span>
            <strong>{formatRupiah(cash.totals.incomeSen)}</strong>
          </div>
          <div>
            <span>Keluar</span>
            <strong>{formatRupiah(cash.totals.expenseSen)}</strong>
          </div>
          <div>
            <span>Saldo awal</span>
            <strong>{formatRupiah(cash.totals.openingBalanceSen)}</strong>
          </div>
        </div>
      </div>
    </article>
  );
}
