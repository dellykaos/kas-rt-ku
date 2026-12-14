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
  const classes = ['report-money'];
  if (amountSen < 0) {
    classes.push('negative-amount');
  }
  if (amountSen === 0) {
    classes.push('zero-amount');
  }
  return <span className={classes.join(' ')}>{formatRupiah(amountSen)}</span>;
}

function shortReportDate(date: string) {
  const [, month, day] = date.split('-');
  return `${day}/${month}`;
}

function reportDate(date: string) {
  return (
    <>
      <span className="date-long">{formatReportDate(date)}</span>
      <span className="date-short">{shortReportDate(date)}</span>
    </>
  );
}

function reportDash() {
  return <span className="report-dash">—</span>;
}

function descInline(value: string) {
  return value ? <span className="desc-inline">{value}</span> : null;
}

function descriptionWithCorrection(description: string, isReversal: boolean) {
  return `${description}${isReversal ? ' (koreksi)' : ''}`;
}

function sectionHeading(id: string, sectionNumber: number, title: string) {
  return (
    <h2 id={id}>
      <span className="report-section-number">{sectionNumber}.</span>
      {' '}
      {title}
    </h2>
  );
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
      <header className="page-heading no-print">
        <p className="eyebrow">Laporan</p>
        <h1 id="report-page-title">Laporan kas bulanan</h1>
        <p>
          {ready
            ? `Periode ${formatReportDate(ready.period.startDate)} sampai ${formatReportDate(ready.period.endDate)}. PDF, CSV, dan ringkasan WA memakai angka yang sama dengan halaman ini.`
            : 'PDF, CSV, dan ringkasan WA memakai angka yang sama dengan halaman ini.'}
        </p>
      </header>

      <div className="report-controls no-print">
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
          {ready && (
            <div className="report-actions">
              <button className="primary-button report-action-pdf" type="button" onClick={() => window.print()}>Unduh PDF</button>
              <a className="quiet-button report-link-button report-action-csv" href={`/api/reports/monthly.csv?${csvQuery.toString()}`} download>Unduh CSV</a>
              <button className="quiet-button report-action-wa" type="button" onClick={() => void copySummary()} disabled={copyPending}>
                {copyPending ? 'Menyalin…' : 'Salin ringkasan WA'}
              </button>
            </div>
          )}
        </div>
        {monthError && <p className="form-error" role="alert">{monthError}</p>}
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
  const householdHalf = Math.ceil(report.householdStatuses.length / 2);

  return (
    <article className="report-document" aria-label={`Laporan Kas Bulanan ${formatReportMonth(report.month)}`}>
      <section className="report-section report-title-section" aria-labelledby="report-section-1">
        {sectionHeading('report-section-1', 1, 'Judul dan periode')}
        <div className="report-document-title">
          <p className="eyebrow">Kas RT</p>
          <h2>{report.title}</h2>
          <p>
            Periode {formatReportDate(report.period.startDate)} sampai {formatReportDate(report.period.endDate)}
            {' '}({formatReportMonth(report.month)})
          </p>
        </div>
      </section>

      <section className="report-section" aria-labelledby="report-section-2">
        {sectionHeading('report-section-2', 2, 'Saldo awal')}
        <AccountBalanceTable rows={report.openingBalances.accounts} totalSen={report.openingBalances.totalSen} totalLabel="Total saldo awal" />
      </section>

      <section className="report-section" aria-labelledby="report-section-3">
        {sectionHeading('report-section-3', 3, 'Penerimaan rekening')}
        <ReceiptsTable section={report.bca} />
      </section>

      <section className="report-section" aria-labelledby="report-section-4">
        {sectionHeading('report-section-4', 4, 'Pengeluaran rekening')}
        <ExpensesTable section={report.bca} />
      </section>

      <section className="report-section" aria-labelledby="report-section-5">
        {sectionHeading('report-section-5', 5, 'Penerimaan dan pengeluaran Cash')}
        <h3 className="report-subheading">Penerimaan Cash</h3>
        <ReceiptsTable section={report.cash} />
        <h3 className="report-subheading">Pengeluaran Cash</h3>
        <ExpensesTable section={report.cash} />
      </section>

      <section className="report-section" aria-labelledby="report-section-6">
        {sectionHeading('report-section-6', 6, 'Pindah dana')}
        <div className="report-table-wrap">
          <table className="report-table transfer-table">
            <colgroup>
              <col className="col-date" />
              <col className="col-account" />
              <col className="col-account col-desc" />
              <col className="col-desc" />
              <col className="col-amount" />
            </colgroup>
            <thead>
              <tr><th>Tanggal</th><th>Dari</th><th className="col-desc">Ke</th><th className="col-desc">Keterangan</th><th className="numeric">Nominal</th></tr>
            </thead>
            <tbody>
              {report.transfers.length === 0 && <tr className="report-empty-row"><td colSpan={5}>Tidak ada pindah dana pada periode ini.</td></tr>}
              {report.transfers.map((transfer, index) => {
                const description = 'description' in transfer ? transfer.description : transfer.label;
                const fullDescription = descriptionWithCorrection(description, 'entryKind' in transfer && transfer.entryKind === 'reversal');
                return (
                  <tr key={`transfer-${transfer.txDate}-${index}`}>
                    <td>{reportDate(transfer.txDate)}</td>
                    <td>
                      {transfer.fromLabel}
                      <span className="to-inline"> → {transfer.toLabel}</span>
                      {descInline(fullDescription)}
                    </td>
                    <td className="col-desc">{transfer.toLabel}</td>
                    <td className="col-desc">{fullDescription}</td>
                    <td className="numeric">{money(transfer.amountSen)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <section className="report-section" aria-labelledby="report-section-7">
        {sectionHeading('report-section-7', 7, 'Saldo akhir')}
        <AccountBalanceTable rows={report.closingBalances.accounts} totalSen={report.closingBalances.totalSen} totalLabel="Sisa saldo" />
        <p className="report-crosscheck">
          Cek silang: saldo awal {money(report.crossCheck.openingTotalSen)} + penerimaan {money(report.crossCheck.signedIncomeSen)} − pengeluaran {money(report.crossCheck.signedExpenseSen)} = {money(report.crossCheck.expectedClosingTotalSen)}
        </p>
      </section>

      <section className="report-section" aria-labelledby="report-section-8">
        {sectionHeading('report-section-8', 8, 'Tanda tangan')}
        <div className="signature-grid">
          <div>
            <h3>Tempat dan tanggal</h3>
            <p className="signature-placedate"><span>{report.signature.place || '________________'}</span>, {formatReportDate(report.signature.date)}</p>
          </div>
          {'treasurerName' in report.signature && (
            <>
              <div>
                <h3>Bendahara</h3>
                <div className="signature-space" aria-hidden="true" />
                <p className={`signature-name ${report.signature.treasurerName ? 'is-filled' : 'is-empty'}`}>{report.signature.treasurerName || '________________'}</p>
              </div>
              <div>
                <h3>Wakil Bendahara</h3>
                <div className="signature-space" aria-hidden="true" />
                <p className={`signature-name ${report.signature.deputyName ? 'is-filled' : 'is-empty'}`}>{report.signature.deputyName || '________________'}</p>
              </div>
            </>
          )}
        </div>
      </section>

      <section className="report-section" aria-labelledby="report-section-9">
        {sectionHeading('report-section-9', 9, 'Detail pengeluaran')}
        <div className="report-table-wrap">
          <table className="report-table expense-detail-table">
            <colgroup>
              <col className="col-date" />
              <col className="col-account9 col-desc" />
              <col className="col-category9" />
              <col className="col-desc" />
              <col className="col-amount" />
            </colgroup>
            <thead>
              <tr><th>Tanggal</th><th className="col-desc">Akun</th><th>Kategori</th><th className="col-desc">Keterangan</th><th className="numeric">Nominal</th></tr>
            </thead>
            <tbody>
              {report.expenseDetails.length === 0 && <tr className="report-empty-row"><td colSpan={5}>Tidak ada pengeluaran pada periode ini.</td></tr>}
              {report.expenseDetails.map((expense, index) => {
                const description = 'description' in expense ? expense.description : expense.label;
                const fullDescription = descriptionWithCorrection(description, 'entryKind' in expense && expense.entryKind === 'reversal');
                const category = 'categoryName' in expense ? expense.categoryName : expense.label;
                return (
                  <tr key={`expense-${expense.txDate}-${index}`}>
                    <td>{reportDate(expense.txDate)}</td>
                    <td className="col-desc">{expense.accountLabel}</td>
                    <td>{category}{descInline(`${fullDescription} · ${expense.accountLabel}`)}</td>
                    <td className="col-desc">{fullDescription}</td>
                    <td className="numeric">{money(expense.amountSen)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <section className="report-section" aria-labelledby="report-section-10">
        {sectionHeading('report-section-10', 10, 'Informasi iuran per kavling')}
        <div className="report-screen-only household-status-screen">
          <HouseholdStatusTable rows={report.householdStatuses.slice(0, householdHalf)} />
          <HouseholdStatusTable rows={report.householdStatuses.slice(householdHalf)} />
        </div>
        <div className="report-print-only">
          <HouseholdStatusTable rows={report.householdStatuses} />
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
        <colgroup>
          <col />
          <col className="col-amount" />
        </colgroup>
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
        <colgroup>
          <col className="col-date" />
          <col className="col-kind" />
          <col className="col-desc" />
          <col className="col-amount" />
        </colgroup>
        <thead>
          <tr><th>Tanggal</th><th>Jenis</th><th className="col-desc">Keterangan</th><th className="numeric">Nominal</th></tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key}>
              <td>{row.date ? reportDate(row.date) : reportDash()}</td>
              <th scope="row">{row.label}{descInline(row.description)}</th>
              <td className="col-desc">{row.description}</td>
              <td className="numeric">{money(row.amountSen)}</td>
            </tr>
          ))}
          <tr className="report-total-row">
            <td>{reportDash()}</td>
            <th scope="row">Total penerimaan{descInline(section.label)}</th>
            <td className="col-desc">{section.label}</td>
            <td className="numeric">{money(section.receipts.totalSen)}</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

function ExpensesTable({ section }: { section: ReportAccountForRole }) {
  return (
    <div className="report-table-wrap">
      <table className="report-table">
        <colgroup>
          <col className="col-date" />
          <col className="col-kind" />
          <col className="col-desc" />
          <col className="col-amount" />
        </colgroup>
        <thead>
          <tr><th>Tanggal</th><th>Kategori</th><th className="col-desc">Keterangan</th><th className="numeric">Nominal</th></tr>
        </thead>
        <tbody>
          {section.expenses.byCategory.length === 0 && <tr className="report-empty-row"><td colSpan={4}>Tidak ada pengeluaran pada periode ini.</td></tr>}
          {section.expenses.byCategory.map((category) => (
            <Fragment key={category.categoryName}>
              <tr className="report-category-row">
                <th colSpan={3} scope="rowgroup">{category.categoryName}</th>
                <td className="numeric">{money(category.totalSen)}</td>
              </tr>
              {category.items.map((item, index) => {
                const description = 'description' in item ? item.description : item.label;
                const fullDescription = descriptionWithCorrection(description, 'entryKind' in item && item.entryKind === 'reversal');
                return (
                  <tr key={`${category.categoryName}-${item.txDate}-${index}`}>
                    <td>{reportDate(item.txDate)}</td>
                    <td>
                      <span className="report-cat-name">{'categoryName' in item ? item.categoryName : category.categoryName}</span>
                      {descInline(fullDescription)}
                    </td>
                    <td className="col-desc">{fullDescription}</td>
                    <td className="numeric">{money(item.amountSen)}</td>
                  </tr>
                );
              })}
            </Fragment>
          ))}
          <tr className="report-total-row">
            <td>{reportDash()}</td>
            <th scope="row">Total pengeluaran{descInline(section.label)}</th>
            <td className="col-desc">{section.label}</td>
            <td className="numeric">{money(section.expenses.totalSen)}</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

function HouseholdStatusTable({ rows }: { rows: ReportReadyForRole['householdStatuses'] }) {
  return (
    <div className="report-table-wrap">
      <table className="report-table household-status-table">
        <colgroup>
          <col className="col-kavling" />
          <col className="col-status" />
          <col className="col-months" />
          <col className="col-amount household-amount" />
        </colgroup>
        <thead>
          <tr><th>Kavling</th><th>Status</th><th className="numeric">Sisa tunggakan</th><th className="numeric">Tunggakan aktif</th></tr>
        </thead>
        <tbody>
          {rows.length === 0 && <tr className="report-empty-row"><td colSpan={4}>Belum ada data kavling.</td></tr>}
          {rows.map((household) => {
            const hasArrears = household.remainingArrearsMonths > 0;
            return (
              <tr key={household.label}>
                <th scope="row">{household.label}</th>
                <td>{household.status}</td>
                <td className={`numeric ${hasArrears ? 'arrears-warning' : 'zero-amount'}`}>{household.remainingArrearsMonths} bulan</td>
                <td className={`numeric ${hasArrears ? 'arrears-warning' : ''}`}>{money(household.totalActiveArrearsAmountSen)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
