import { Fragment, useEffect, useState } from 'react';
import { api, ApiError, type MonthlyReportAccountSection, type MonthlyReportReady, type MonthlyReportResult, type UserRole } from './api';
import type { ReportReadyForRole, ViewerMonthlyReportReady, ViewerReportAccount } from '../shared/monthly-report-projection.js';
import { bookMonth, formatRupiah, isValidMonth } from '../shared/domain.js';
import { formatReportDate, formatReportMonth, monthlyReportWhatsappSummary } from '../shared/monthly-report-view.js';

function todayString(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

async function copyText(value: string) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(value);
    return;
  }
  const textarea = document.createElement('textarea');
  textarea.value = value;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  textarea.select();
  const copied = document.execCommand('copy');
  textarea.remove();
  if (!copied) {
    throw new Error('Clipboard tidak tersedia.');
  }
}

function money(amountSen: number) {
  return <span className={amountSen < 0 ? 'report-money negative-amount' : 'report-money'}>{formatRupiah(amountSen)}</span>;
}

type ReportResultForRole = MonthlyReportResult | ViewerMonthlyReportReady;
type ReportAccountForRole = MonthlyReportAccountSection | ViewerReportAccount;

export default function ReportGatePage({ onOpenSettings, initialMonth, role }: { onOpenSettings: () => void; initialMonth?: string; role: UserRole }) {
  const [month, setMonth] = useState(() => initialMonth && isValidMonth(initialMonth) ? initialMonth : bookMonth(todayString()));
  const [place, setPlace] = useState('');
  const [debouncedPlace, setDebouncedPlace] = useState('');
  const [report, setReport] = useState<ReportResultForRole | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [monthError, setMonthError] = useState('');
  const [copyMessage, setCopyMessage] = useState('');
  const [copyError, setCopyError] = useState('');
  const [copyPending, setCopyPending] = useState(false);
  const [reloadToken, setReloadToken] = useState(0);

  useEffect(() => {
    const timeout = window.setTimeout(() => setDebouncedPlace(place.trim()), 350);
    return () => window.clearTimeout(timeout);
  }, [place]);

  useEffect(() => {
    if (!isValidMonth(month)) {
      setMonthError('Bulan laporan harus memakai format YYYY-MM.');
      setLoading(false);
      return;
    }
    setMonthError('');
    let cancelled = false;

    async function loadReport() {
      setLoading(true);
      setError('');
      try {
        const query = new URLSearchParams({ month });
        if (debouncedPlace) {
          query.set('place', debouncedPlace);
        }
        const result = await api<ReportResultForRole>(`/api/reports/monthly?${query.toString()}`);
        if (!cancelled) {
          setReport(result);
        }
      } catch (caught) {
        if (!cancelled) {
          setReport(null);
          setError(caught instanceof ApiError ? caught.message : 'Laporan bulanan tidak dapat dimuat.');
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    void loadReport();
    return () => {
      cancelled = true;
    };
  }, [month, debouncedPlace, reloadToken]);

  function updatePlace(value: string) {
    setPlace(value);
    setReport((current) => current);
  }

  async function copySummary() {
    if (report?.status !== 'ready') {
      return;
    }
    setCopyPending(true);
    setCopyMessage('');
    setCopyError('');
    try {
      await copyText(monthlyReportWhatsappSummary(report));
      setCopyMessage('Ringkasan WA tersalin.');
    } catch {
      setCopyError('Ringkasan tidak dapat disalin otomatis. Izinkan clipboard lalu coba lagi.');
    } finally {
      setCopyPending(false);
    }
  }

  const csvQuery = new URLSearchParams({ month });
  if (place.trim()) {
    csvQuery.set('place', place.trim());
  }
  const ready = isValidMonth(month) && report?.status === 'ready' ? report : null;

  return (
    <section className="page-section report-page" aria-labelledby="report-page-title">
      <div className="page-heading report-controls no-print">
        <p className="eyebrow">Laporan</p>
        <h1 id="report-page-title">Laporan kas bulanan</h1>
        <p>Satu DTO dipakai untuk HTML, PDF, CSV, dan ringkasan WA agar hitungan tidak berbeda.</p>
        <div className="report-control-grid">
          <div className="field">
            <label htmlFor="report-month">Bulan laporan</label>
            <input
              id="report-month"
              type="month"
              value={month}
              onChange={(event) => setMonth(event.target.value)}
              required
            />
          </div>
          <div className="field">
            <label htmlFor="report-place">Tempat cetak</label>
            <input
              id="report-place"
              type="text"
              value={place}
              maxLength={80}
              placeholder="Contoh: Kota Fiktif"
              onChange={(event) => updatePlace(event.target.value)}
            />
          </div>
        </div>
        {monthError && <p className="form-error" role="alert">{monthError}</p>}
        {ready && (
          <div className="report-actions">
            <button className="primary-button" type="button" onClick={() => window.print()}>Unduh PDF</button>
            <a className="quiet-button report-link-button" href={`/api/reports/monthly.csv?${csvQuery.toString()}`} download>Unduh CSV</a>
            <button className="quiet-button" type="button" onClick={() => void copySummary()} disabled={copyPending}>
              {copyPending ? 'Menyalin…' : 'Salin ringkasan WA'}
            </button>
          </div>
        )}
        {copyMessage && <p className="form-success" role="status">{copyMessage}</p>}
        {copyError && <p className="form-error" role="alert">{copyError}</p>}
      </div>

      {loading && <p className="loading">Memuat laporan…</p>}

      {!loading && error && (
        <div className="empty-panel">
          <span className="ledger-lines" aria-hidden="true" />
          <h2>Laporan tidak dapat dimuat</h2>
          <p className="form-error" role="alert">{error}</p>
          <div className="button-row">
            <button className="quiet-button" type="button" onClick={() => setReloadToken((value) => value + 1)}>Coba lagi</button>
          </div>
        </div>
      )}

      {!loading && !error && report?.status === 'unconfigured' && (
        <div className="empty-panel">
          <span className="ledger-lines" aria-hidden="true" />
          <h2>Saldo awal kas belum ditetapkan</h2>
          <p>Laporan diblokir agar tidak menampilkan saldo Rp0 palsu. Tetapkan bulan buku pertama serta saldo Rekening BCA dan Cash di Pengaturan terlebih dahulu.</p>
          <div className="button-row">
            {role !== 'viewer' && <button className="primary-button" type="button" onClick={onOpenSettings}>Buka Pengaturan</button>}
          </div>
        </div>
      )}

      {!loading && !error && report?.status === 'before_opening' && (
        <div className="empty-panel">
          <span className="ledger-lines" aria-hidden="true" />
          <h2>Pembukuan kas dimulai {formatReportMonth(report.openingMonth)}</h2>
          <p>Bulan ini berada sebelum pembukuan kas dibuka, jadi laporan dan ekspor tidak ditampilkan.</p>
        </div>
      )}

      {!loading && !error && ready && <MonthlyReportDocument report={ready} />}
    </section>
  );
}

function MonthlyReportDocument({ report }: { report: ReportReadyForRole }) {
  return (
    <article className="report-document" aria-label={`Laporan Kas Bulanan ${formatReportMonth(report.month)}`}>
      <section className="report-section report-title-section" aria-labelledby="report-section-1">
        <h2 id="report-section-1">1. Judul dan periode</h2>
        <div className="report-document-title">
          <p className="eyebrow">Kas RT</p>
          <h1>{report.title}</h1>
          <p>
            Periode {formatReportDate(report.period.startDate)} sampai {formatReportDate(report.period.endDate)}
            {' '}({formatReportMonth(report.month)})
          </p>
        </div>
      </section>

      <section className="report-section" aria-labelledby="report-section-2">
        <h2 id="report-section-2">2. Saldo awal</h2>
        <AccountBalanceTable rows={report.openingBalances.accounts} totalSen={report.openingBalances.totalSen} totalLabel="Total saldo awal" />
      </section>

      <section className="report-section" aria-labelledby="report-section-3">
        <h2 id="report-section-3">3. Penerimaan rekening</h2>
        <ReceiptsTable section={report.bca} />
      </section>

      <section className="report-section" aria-labelledby="report-section-4">
        <h2 id="report-section-4">4. Pengeluaran rekening</h2>
        <ExpensesTable section={report.bca} />
      </section>

      <section className="report-section" aria-labelledby="report-section-5">
        <h2 id="report-section-5">5. Penerimaan dan pengeluaran Cash</h2>
        <h3 className="report-subheading">Penerimaan Cash</h3>
        <ReceiptsTable section={report.cash} />
        <h3 className="report-subheading">Pengeluaran Cash</h3>
        <ExpensesTable section={report.cash} />
      </section>

      <section className="report-section" aria-labelledby="report-section-6">
        <h2 id="report-section-6">6. Pindah dana</h2>
        <div className="report-table-wrap">
          <table className="report-table">
            <thead>
              <tr><th>Tanggal</th><th>Dari</th><th>Ke</th><th>Keterangan</th><th className="numeric">Nominal</th></tr>
            </thead>
            <tbody>
              {report.transfers.length === 0 && <tr><td colSpan={5}>Tidak ada pindah dana pada periode ini.</td></tr>}
              {report.transfers.map((transfer, index) => (
                <tr key={`transfer-${transfer.txDate}-${index}`}>
                  <td>{formatReportDate(transfer.txDate)}</td>
                  <td>{transfer.fromLabel}</td>
                  <td>{transfer.toLabel}</td>
                  <td>{'description' in transfer ? transfer.description : transfer.label}{'entryKind' in transfer && transfer.entryKind === 'reversal' ? ' (koreksi)' : ''}</td>
                  <td className="numeric">{money(transfer.amountSen)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="report-section" aria-labelledby="report-section-7">
        <h2 id="report-section-7">7. Saldo akhir</h2>
        <AccountBalanceTable rows={report.closingBalances.accounts} totalSen={report.closingBalances.totalSen} totalLabel="Sisa saldo" />
        <p className="report-crosscheck">
          Cek silang: {money(report.crossCheck.openingTotalSen)} + {money(report.crossCheck.signedIncomeSen)} − {money(report.crossCheck.signedExpenseSen)} = {money(report.crossCheck.expectedClosingTotalSen)}
        </p>
      </section>

      <section className="report-section" aria-labelledby="report-section-8">
        <h2 id="report-section-8">8. Tanda tangan</h2>
        <div className="signature-grid">
          <div>
            <h3>Tempat dan tanggal</h3>
            <p><span>{report.signature.place || '________________'}</span>, {formatReportDate(report.signature.date)}</p>
          </div>
          {'treasurerName' in report.signature && (
            <>
              <div>
                <h3>Bendahara</h3>
                <p className="signature-name">{report.signature.treasurerName || '________________'}</p>
              </div>
              <div>
                <h3>Wakil Bendahara</h3>
                <p className="signature-name">{report.signature.deputyName || '________________'}</p>
              </div>
            </>
          )}
        </div>
      </section>

      <section className="report-section" aria-labelledby="report-section-9">
        <h2 id="report-section-9">9. Detail pengeluaran</h2>
        <div className="report-table-wrap">
          <table className="report-table">
            <thead>
              <tr><th>Tanggal</th><th>Akun</th><th>Kategori</th><th>Keterangan</th><th className="numeric">Nominal</th></tr>
            </thead>
            <tbody>
              {report.expenseDetails.length === 0 && <tr><td colSpan={5}>Tidak ada pengeluaran pada periode ini.</td></tr>}
              {report.expenseDetails.map((expense, index) => (
                <tr key={`expense-${expense.txDate}-${index}`}>
                  <td>{formatReportDate(expense.txDate)}</td>
                  <td>{expense.accountLabel}</td>
                  <td>{'categoryName' in expense ? expense.categoryName : expense.label}</td>
                  <td>{'description' in expense ? expense.description : expense.label}{'entryKind' in expense && expense.entryKind === 'reversal' ? ' (koreksi)' : ''}</td>
                  <td className="numeric">{money(expense.amountSen)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="report-section" aria-labelledby="report-section-10">
        <h2 id="report-section-10">10. Informasi iuran per kavling</h2>
        <div className="report-table-wrap">
          <table className="report-table household-status-table">
            <thead>
              <tr><th>Kavling</th><th>Status</th><th className="numeric">Sisa tunggakan</th><th className="numeric">Tunggakan aktif</th></tr>
            </thead>
            <tbody>
              {report.householdStatuses.length === 0 && <tr><td colSpan={4}>Belum ada data kavling.</td></tr>}
              {report.householdStatuses.map((household) => (
                <tr key={household.label}>
                  <th scope="row">{household.label}</th>
                  <td>{household.status}</td>
                  <td className="numeric">{household.remainingArrearsMonths} bulan</td>
                  <td className="numeric">{money(household.totalActiveArrearsAmountSen)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </article>
  );
}

function AccountBalanceTable({ rows, totalSen, totalLabel }: {
  rows: MonthlyReportReady['openingBalances']['accounts'];
  totalSen: number;
  totalLabel: string;
}) {
  return (
    <div className="report-table-wrap">
      <table className="report-table compact-table">
        <thead>
          <tr><th>Akun</th><th className="numeric">Nominal</th></tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.accountId}><th scope="row">{row.label}</th><td className="numeric">{money(row.amountSen)}</td></tr>
          ))}
          <tr className="report-total-row"><th scope="row">{totalLabel}</th><td className="numeric">{money(totalSen)}</td></tr>
        </tbody>
      </table>
    </div>
  );
}

function ReceiptsTable({ section }: { section: ReportAccountForRole }) {
  const rows: Array<{ key: string; date: string; label: string; description: string; amountSen: number }> = [
    { key: 'dues', date: '', label: 'Iuran warga', description: 'Alokasi bulan berjalan', amountSen: section.receipts.duesSen },
    { key: 'additional', date: '', label: 'Penambahan iuran', description: 'Tunggakan atau bulan berikutnya', amountSen: section.receipts.additionalDuesSen },
    { key: 'unique', date: '', label: 'Kode unik transfer', description: 'Selisih nominal transfer aktual', amountSen: section.receipts.uniqueCodeSen },
    ...section.receipts.paymentCorrections.map((correction, index) => ({
      key: `payment-correction-${index}`,
      date: correction.paidOn,
      label: correction.label,
      description: 'paymentId' in correction ? `Payment #${correction.paymentId}` : '',
      amountSen: correction.amountSen
    })),
    ...section.receipts.otherIncome.map((income, index) => ({
      key: `income-${index}`,
      date: income.txDate,
      label: income.label,
      description: 'description' in income ? income.description : '',
      amountSen: income.amountSen
    }))
  ];

  return (
    <div className="report-table-wrap">
      <table className="report-table">
        <thead>
          <tr><th>Tanggal</th><th>Jenis</th><th>Keterangan</th><th className="numeric">Nominal</th></tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key}>
              <td>{row.date ? formatReportDate(row.date) : '—'}</td>
              <th scope="row">{row.label}</th>
              <td>{row.description}</td>
              <td className="numeric">{money(row.amountSen)}</td>
            </tr>
          ))}
          <tr className="report-total-row"><td>—</td><th scope="row">Total penerimaan</th><td>{section.label}</td><td className="numeric">{money(section.receipts.totalSen)}</td></tr>
        </tbody>
      </table>
    </div>
  );
}

function ExpensesTable({ section }: { section: ReportAccountForRole }) {
  return (
    <div className="report-table-wrap">
      <table className="report-table">
        <thead>
          <tr><th>Tanggal</th><th>Kategori</th><th>Keterangan</th><th className="numeric">Nominal</th></tr>
        </thead>
        <tbody>
          {section.expenses.byCategory.length === 0 && <tr><td colSpan={4}>Tidak ada pengeluaran pada periode ini.</td></tr>}
          {section.expenses.byCategory.map((category) => (
            <Fragment key={category.categoryName}>
              <tr className="report-category-row">
                <th colSpan={3} scope="rowgroup">{category.categoryName}</th>
                <td className="numeric">{money(category.totalSen)}</td>
              </tr>
              {category.items.map((item, index) => (
                <tr key={`${category.categoryName}-${item.txDate}-${index}`}>
                  <td>{formatReportDate(item.txDate)}</td>
                  <td>{'categoryName' in item ? item.categoryName : category.categoryName}</td>
                  <td>{'description' in item ? item.description : item.label}{'entryKind' in item && item.entryKind === 'reversal' ? ' (koreksi)' : ''}</td>
                  <td className="numeric">{money(item.amountSen)}</td>
                </tr>
              ))}
            </Fragment>
          ))}
          <tr className="report-total-row"><td>—</td><th scope="row">Total pengeluaran</th><td>{section.label}</td><td className="numeric">{money(section.expenses.totalSen)}</td></tr>
        </tbody>
      </table>
    </div>
  );
}
