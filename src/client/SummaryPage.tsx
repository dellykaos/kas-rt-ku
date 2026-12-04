import { useEffect, useRef, useState } from 'react';
import { api, ApiError, type DuesSummary } from './api';
import {
  arrearsBarPercent,
  formatMonthLong,
  summaryBilledTitle,
  summaryCoveragePercent,
  summaryCoverageText,
  summaryProgressCaption,
  summaryRunningStatus
} from './summary-page';
import { formatRupiah } from '../shared/domain.js';

function todayString(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

export default function SummaryPage({
  onOpenHouseholds,
  onOpenPayments,
  onOpenArrears
}: {
  onOpenHouseholds: () => void;
  onOpenPayments: () => void;
  onOpenArrears: () => void;
}) {
  const [date, setDate] = useState(todayString);
  const [result, setResult] = useState<DuesSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadToken, setReloadToken] = useState(0);
  const requestSequence = useRef(0);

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

  const hasHouseholds = (result?.household_count ?? 0) > 0;
  const largestArrearsSen = Math.max(0, ...(result?.top_arrears.map((row) => row.total_amount_sen) ?? [0]));
  const coverageWidth = result && result.billed_count > 0 ? Math.round(result.coverage_ratio * 100) : 0;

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
                  <p>{result.cycle_status === 'open' ? 'Tagihan berjalan' : result.cycle_status === 'due_passed' ? 'Lewat jatuh tempo' : 'Belum ada siklus'}</p>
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

          <div className="summary-secondary-grid">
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
              <p className="summary-caption">{summaryCoverageText(result)}</p>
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
        </div>
      )}
    </section>
  );
}
