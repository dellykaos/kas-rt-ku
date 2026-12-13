import { useEffect, useRef, useState } from 'react';
import { api, ApiError, type CashSummary, type DuesSummary, type Household, type UserRole } from './api';
import {
  arrearsBarPercent,
  cashBalanceSparklinePoints,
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
  summaryCoveragePercent,
  summaryCoverageText,
} from './summary-page';
import { formatRupiah } from '../shared/domain.js';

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

function monthBadge(month: string | null): string {
  if (!month) {
    return '—';
  }
  const [year, monthNumber] = month.split('-').map(Number);
  return new Intl.DateTimeFormat('id-ID', { month: 'short' }).format(new Date(year, monthNumber - 1, 1));
}

export default function SummaryPage({
  onOpenHouseholds,
  onOpenHousehold,
  onOpenPayments,
  onOpenArrears,
  onOpenCash,
  onOpenReport,
  onOpenSettings,
  role
}: {
  role: UserRole;
  onOpenHouseholds: () => void;
  onOpenHousehold: (householdId: number) => void;
  onOpenPayments: () => void;
  onOpenArrears: () => void;
  onOpenCash?: (month: string) => void;
  onOpenReport: (month: string) => void;
  onOpenSettings: () => void;
}) {
  const [date, setDate] = useState(todayString);
  const [result, setResult] = useState<DuesSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadToken, setReloadToken] = useState(0);
  const requestSequence = useRef(0);

  const [cash, setCash] = useState<CashSummary | null>(null);
  const [cashLoading, setCashLoading] = useState(true);
  const [cashError, setCashError] = useState('');
  const [cashReloadToken, setCashReloadToken] = useState(0);
  const cashRequestSequence = useRef(0);

  const [searchQuery, setSearchQuery] = useState('');
  const [householdRows, setHouseholdRows] = useState<Household[] | null>(null);
  const householdRequestSequence = useRef(0);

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

  const cashMonth = result?.book_month ?? '';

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

  const isViewer = role === 'viewer';
  const canOpenOperationalPages = role !== 'viewer';
  const hasHouseholds = (result?.household_count ?? 0) > 0;
  const searchActive = !isViewer && searchQuery.trim() !== '';
  const searchResults = searchActive && householdRows ? filterHouseholdsByLabel(householdRows, searchQuery) : [];
  const readyCash: Extract<CashSummary, { status: 'ready' }> | null =
    !cashLoading && !cashError && cash?.status === 'ready' ? cash : null;

  return (
    <section className="page-section summary-page" aria-labelledby="summary-title">
      <div className="summary-toolbar glass-surface" role="search">
        {!isViewer && (
        <div className="summary-search-field">
          <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <circle cx="11" cy="11" r="7" />
            <path d="M20 20l-3.5-3.5" />
          </svg>
          <label className="sr-only" htmlFor="summary-search">Cari kavling</label>
          <input
            id="summary-search"
            type="search"
            value={searchQuery}
            placeholder="Cari kavling, mis. 18 atau 6A"
            onChange={(event) => setSearchQuery(event.target.value)}
          />
        </div>
        )}
        <div className="summary-date-field">
          <label htmlFor="summary-date">Tanggal posisi</label>
          <input
            id="summary-date"
            type="date"
            value={date}
            onChange={(event) => setDate(event.target.value)}
          />
        </div>
        {hasHouseholds && role === 'bendahara' && (
          <button className="summary-primary-action" type="button" onClick={onOpenPayments}>
            + Catat pembayaran
          </button>
        )}
      </div>

      <div className="summary-page-head">
        <div>
          <p className="eyebrow">Ringkasan kas</p>
          <h1 id="summary-title">Iuran dan tunggakan</h1>
        </div>
        <p>Posisi data mengikuti Tanggal posisi. Nominal iuran tidak memakai tanda arah.</p>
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
          {!isViewer && (
            <button className="summary-secondary-action" type="button" onClick={onOpenSettings}>
              Buka Pengaturan
            </button>
          )}
        </div>
      )}

      {!cashLoading && !cashError && cash?.status === 'before_opening' && (
        <div className="summary-panel summary-empty">
          <h2>{cash.message}</h2>
          <p>Periode ini berada sebelum awal pembukuan kas.</p>
        </div>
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
          {canOpenOperationalPages && (
            <button className="summary-secondary-action" type="button" onClick={onOpenHouseholds}>
              Buka Rumah
            </button>
          )}
        </div>
      )}

      {!loading && !error && result && result.household_count > 0 && (
        <div className="summary-content">
          <section className="summary-kpis" aria-label="Angka utama">
            <DuesKpi result={result} />
            {readyCash && <CashKpi cash={readyCash} />}
            <ArrearsKpi result={result} />
          </section>

          <TopArrearsPanel result={result} onOpenArrears={canOpenOperationalPages ? onOpenArrears : undefined} />

          {readyCash && (
            <>
              <div className="summary-middle-grid">
                <CashBalancePanel cash={readyCash} onOpenCash={canOpenOperationalPages ? onOpenCash : undefined} onOpenReport={onOpenReport} />
                <RecentTransactionsPanel cash={readyCash} onOpenCash={canOpenOperationalPages ? onOpenCash : undefined} />
              </div>
              <div className="summary-bottom-grid">
                <AccountsPanel cash={readyCash} />
                <ExpensePanel cash={readyCash} />
              </div>
            </>
          )}
        </div>
      )}
    </section>
  );
}

function DuesKpi({ result }: { result: DuesSummary }) {
  const cycleText = result.cycle_status === 'open'
    ? 'Tagihan berjalan'
    : result.cycle_status === 'due_passed'
      ? 'Lewat jatuh tempo'
      : 'Belum ada siklus';
  return (
    <article className="summary-panel summary-kpi summary-kpi-dues" aria-labelledby="summary-billed-title">
      <span className="summary-month-badge" aria-hidden="true">{monthBadge(result.billed_month)}</span>
      <h2 id="summary-billed-title">{summaryBilledTitle(result)}</h2>
      <p className="summary-kpi-sub">
        {cycleText}{result.due_date ? ` · Jatuh tempo ${formatDateShort(result.due_date)}` : ''}
      </p>
      {result.billed_count === 0 ? (
        <div className="summary-empty-copy compact">
          <strong>Belum ada kavling yang ditagih</strong>
          <p>Kavling yang mulai ditagih pada masa depan tidak masuk hitungan bulan ini.</p>
        </div>
      ) : (
        <>
          <div className="summary-gauge-row">
            <div className="summary-coverage-visual" role="img" aria-label={summaryCoverageText(result)}>
              <svg viewBox="0 0 120 72" aria-hidden="true" focusable="false">
                <path className="summary-coverage-base" d="M 12 62 A 48 48 0 0 1 108 62" />
                <path
                  className="summary-coverage-value"
                  d="M 12 62 A 48 48 0 0 1 108 62"
                  pathLength={100}
                  strokeDasharray={`${Math.round(result.coverage_ratio * 100)} 100`}
                />
              </svg>
              <strong>{summaryCoveragePercent(result)}</strong>
            </div>
            <div className="summary-gauge-copy">
              <strong>{result.paid_count} dari {result.billed_count}</strong>
              <span>kavling lunas</span>
            </div>
          </div>
        </>
      )}
    </article>
  );
}

function CashKpi({ cash }: { cash: Extract<CashSummary, { status: 'ready' }> }) {
  const points = cashBalanceSparklinePoints(cash.daily, cash.totals.openingBalanceSen);
  return (
    <article className="summary-panel summary-kpi summary-kpi-cash" aria-labelledby="summary-cash-kpi-title">
      <div className="summary-kpi-top">
        <h2 id="summary-cash-kpi-title">Saldo kas RT</h2>
        <svg className="summary-sparkline" viewBox="0 0 110 40" aria-hidden="true" focusable="false">
          <polyline points={points} />
        </svg>
      </div>
      <strong className="summary-kpi-value">{formatRupiah(cash.totals.closingBalanceSen)}</strong>
      <div className="summary-kpi-foot">
        <span>Saldo awal</span>
        <strong>{formatRupiah(cash.totals.openingBalanceSen)}</strong>
      </div>
    </article>
  );
}

function ArrearsKpi({ result }: { result: DuesSummary }) {
  return (
    <article className="summary-panel summary-kpi summary-kpi-arrears" aria-labelledby="summary-arrears-kpi-title">
      <div className="summary-kpi-top">
        <h2 id="summary-arrears-kpi-title">Tunggakan lewat jatuh tempo</h2>
      </div>
      <strong className="summary-kpi-value">{formatRupiah(result.arrears_amount_sen)}</strong>
      <div className="summary-kpi-foot">
        <span>Kavling menunggak</span>
        <strong>{result.arrears_households} kavling</strong>
      </div>
    </article>
  );
}

function TopArrearsPanel({ result, onOpenArrears }: { result: DuesSummary; onOpenArrears?: () => void }) {
  const largestArrearsSen = Math.max(0, ...result.top_arrears.map((row) => row.total_amount_sen));
  return (
    <section className="summary-panel summary-top-panel" aria-labelledby="summary-top-title">
      <header className="summary-panel-header">
        <h2 id="summary-top-title">Tunggakan terbesar <span>· tiga kavling dengan nominal tertinggi</span></h2>
        <button className="summary-text-action" type="button" onClick={onOpenArrears}>
          Lihat daftar tagihan <span aria-hidden="true">›</span>
        </button>
      </header>
      {result.top_arrears.length === 0 ? (
        <div className="summary-empty-copy compact">
          <strong>Rp0</strong>
          <p>Tidak ada tunggakan aktif.</p>
        </div>
      ) : (
        <div className="summary-table-wrap">
          <table className="summary-arrears-table">
            <thead>
              <tr>
                <th scope="col">Kavling</th>
                <th scope="col" className="col-months">Lama</th>
                <th scope="col" className="col-bar">Proporsi</th>
                <th scope="col" className="num">Nominal</th>
              </tr>
            </thead>
            <tbody>
              {result.top_arrears.map((row) => (
                <tr key={row.household_id}>
                  <td className="summary-household-cell">Kavling {row.label}</td>
                  <td className="col-months"><span className="summary-month-pill">{row.arrears_months} bulan</span></td>
                  <td className="col-bar">
                    <span className="summary-top-bar" aria-hidden="true">
                      <span style={{ width: `${arrearsBarPercent(row.total_amount_sen, largestArrearsSen)}%` }} />
                    </span>
                  </td>
                  <td className="num summary-top-amount">{formatRupiah(row.total_amount_sen)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function RecentTransactionsPanel({
  cash,
  onOpenCash
}: {
  cash: Extract<CashSummary, { status: 'ready' }>;
  onOpenCash?: (month: string) => void;
}) {
  return (
    <section className="summary-panel summary-recent-panel" aria-labelledby="summary-recent-title">
      <header className="summary-panel-header">
        <h2 id="summary-recent-title">Transaksi terakhir</h2>
        {onOpenCash && (
          <button className="summary-text-action" type="button" onClick={() => onOpenCash(cash.period.month)}>
            Lihat buku kas <span aria-hidden="true">›</span>
          </button>
        )}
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
    </section>
  );
}

function AccountsPanel({ cash }: { cash: Extract<CashSummary, { status: 'ready' }> }) {
  return (
    <section className="summary-panel summary-accounts-panel" aria-labelledby="summary-accounts-title">
      <header className="summary-panel-header">
        <h2 id="summary-accounts-title">Saldo per akun</h2>
      </header>
      <div className="summary-table-wrap">
        <table className="summary-accounts-table">
          <thead>
            <tr>
              <th scope="col">Akun</th>
              <th scope="col" className="num col-open">Saldo awal</th>
              <th scope="col" className="num">Saldo</th>
            </tr>
          </thead>
          <tbody>
            {cash.accounts.map((account) => (
              <tr key={account.accountId}>
                <td className="summary-account-name">
                  <span className={`summary-account-dot ${account.accountId}`} aria-hidden="true" />
                  <span className="summary-account-label">{account.label}</span>
                  <small>Saldo awal {formatRupiah(account.openingBalanceSen)}</small>
                </td>
                <td className="num col-open">{formatRupiah(account.openingBalanceSen)}</td>
                <td className="num"><strong>{formatRupiah(account.closingBalanceSen)}</strong></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function ExpensePanel({ cash }: { cash: Extract<CashSummary, { status: 'ready' }> }) {
  return (
    <section className="summary-panel summary-expense-panel" aria-labelledby="summary-expense-title">
      <header className="summary-panel-header">
        <h2 id="summary-expense-title">Rincian pengeluaran <span>· {formatMonthLong(cash.period.month)}</span></h2>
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
    </section>
  );
}

function CashBalancePanel({
  cash,
  onOpenCash,
  onOpenReport
}: {
  cash: Extract<CashSummary, { status: 'ready' }>;
  onOpenCash?: (month: string) => void;
  onOpenReport: (month: string) => void;
}) {
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const maxSen = cashChartMaxSen(cash.daily);
  const hasChartActivity = cash.daily.some(
    (bucket) => bucket.state === 'observed' && ((bucket.incomeSen ?? 0) !== 0 || (bucket.expenseSen ?? 0) !== 0)
  );
  const selected = selectedDate ? cash.daily.find((bucket) => bucket.date === selectedDate) ?? null : null;

  return (
    <article className="summary-panel summary-cash-panel" aria-labelledby="summary-cash-title">
      <header className="summary-panel-header">
        <h2 id="summary-cash-title">
          Arus kas harian <span>· {formatDateShort(cash.period.startDate)}–{formatDateShort(cash.period.endDate)} · diperbarui {new Intl.DateTimeFormat('id-ID', { hour: '2-digit', minute: '2-digit' }).format(new Date(cash.generatedAt))}</span>
        </h2>
        <div className="summary-cash-actions">
          {onOpenCash && (
            <button className="summary-text-action" type="button" onClick={() => onOpenCash(cash.period.month)}>
              Lihat buku kas <span aria-hidden="true">›</span>
            </button>
          )}
          <button className="summary-text-action" type="button" onClick={() => onOpenReport(cash.period.month)}>
            Laporan kas <span aria-hidden="true">›</span>
          </button>
        </div>
      </header>

      <div className="summary-cash-body">
        <div className="summary-chart" role="group" aria-label="Grafik arus kas harian">
          {hasChartActivity ? (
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
          ) : (
            <div className="summary-chart-empty">Belum ada transaksi pada periode ini.</div>
          )}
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
