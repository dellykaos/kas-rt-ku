import { Fragment, useEffect, useState } from 'react';
import { api, ApiError, type MonthlyReportAccountSection, type MonthlyReportReady, type MonthlyReportResult, type UserRole } from './api';
import type { ReportReadyForRole, ViewerMonthlyReportReady, ViewerReportAccount } from '../shared/monthly-report-projection.js';
import { bookMonth, formatRupiah, isValidMonth } from '../shared/domain.js';
import { formatReportDate, formatReportMonth, monthlyReportWhatsappSummary } from '../shared/monthly-report-view.js';
import type { HistoricalCashReportReady, HistoricalCashReportResponse, HistoricalCashReportRow } from '../server/cash-report-history-service.js';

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

type ReportResultForRole = MonthlyReportResult | ViewerMonthlyReportReady;
type ReportPageResult = ReportResultForRole | HistoricalCashReportResponse;
type ReportAccountForRole = MonthlyReportAccountSection | ViewerReportAccount;

function isHistoricalReport(report: ReportPageResult): report is HistoricalCashReportResponse {
  return 'source' in report && report.source === 'historical_workbook';
}

export default function ReportGatePage({ onOpenSettings, initialMonth, role }: { onOpenSettings: () => void; initialMonth?: string; role: UserRole }) {
  const [month, setMonth] = useState(() => initialMonth && isValidMonth(initialMonth) ? initialMonth : bookMonth(todayString()));
  const [place, setPlace] = useState('');
  const [debouncedPlace, setDebouncedPlace] = useState('');
  const [report, setReport] = useState<ReportPageResult | null>(null);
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
        let result = await api<ReportPageResult>(`/api/reports/monthly?${query.toString()}`);
        if (result.status === 'before_opening') {
          result = await api<ReportPageResult>(`/api/reports/historical?${new URLSearchParams({ month }).toString()}`);
        }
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
    if (report?.status !== 'ready' || isHistoricalReport(report)) {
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
  const reportIsHistorical = report ? isHistoricalReport(report) : false;
  const ready = isValidMonth(month) && report?.status === 'ready' && !reportIsHistorical ? report as ReportReadyForRole : null;
  const historicalReady = isValidMonth(month) && report?.status === 'ready' && reportIsHistorical ? report as HistoricalCashReportReady : null;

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
              disabled={reportIsHistorical}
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

      {!loading && !error && report?.status === 'unavailable' && (
        <div className="empty-panel">
          <span className="ledger-lines" aria-hidden="true" />
          <h2>Data tidak tersedia</h2>
          <p>{report.message} Laporan historis hanya mencakup workbook Mei 2024 sampai November 2026 dan tidak mengubah pembukuan berjalan.</p>
        </div>
      )}

      {!loading && !error && report?.status === 'before_opening' && (
        <div className="empty-panel">
          <span className="ledger-lines" aria-hidden="true" />
          <h2>Pembukuan kas dimulai {formatReportMonth(report.openingMonth)}</h2>
          <p>Bulan ini berada sebelum pembukuan kas dibuka, jadi laporan dan ekspor tidak ditampilkan.</p>
        </div>
      )}

      {!loading && !error && historicalReady && <HistoricalReportDocument report={historicalReady} />}
      {!loading && !error && ready && <MonthlyReportDocument report={ready} />}
    </section>
  );
}

function MonthlyReportDocument({ report }: { report: ReportReadyForRole }) {
  const monthName = formatReportMonth(report.month);
  const title = report.branding.titleName
    ? `LAPORAN KAS WARGA ${report.branding.titleName.toUpperCase()}`
    : 'LAPORAN KAS BULANAN';

  return (
    <article className="report-document report-lapkeu" aria-label={`Laporan Kas Bulanan ${monthName}`}>
      <section className="sheet sheet-summary" aria-label="Lembar 1: ringkasan kas">
        {report.branding.kopLines.length > 0 && <ReportKop branding={report.branding} />}
        <div className="doc-body">
          <div className="doc-title">
            <h2>{title}</h2>
            <p>Periode : {formatReportDate(report.period.startDate)} - {formatReportDate(report.period.endDate)}</p>
          </div>
          <AccountBalanceTable caption="Saldo Awal Periode" rows={report.openingBalances.accounts} totalSen={report.openingBalances.totalSen} totalLabel="Total Saldo Awal Periode" />
          <ReceiptsTable caption="Penerimaan Rekening" section={report.bca} monthlyFeeSen={report.monthlyFeeSen} hideZero={false} />
          <ExpensesTable caption="Pengeluaran Rekening" section={report.bca} />
          <ReceiptsTable caption="Penerimaan Cash" section={report.cash} monthlyFeeSen={report.monthlyFeeSen} hideZero={true} />
          <ExpensesTable caption="Pengeluaran Cash" section={report.cash} />
          <TransfersTable report={report} />
          <AccountBalanceTable caption="Saldo Akhir Periode" rows={report.closingBalances.accounts} totalSen={report.closingBalances.totalSen} totalLabel="Sisa Saldo" />
          <p className="crosscheck screen-only">
            Cek silang (hanya di layar): saldo awal {money(report.crossCheck.openingTotalSen)} + penerimaan {money(report.crossCheck.signedIncomeSen)} − pengeluaran {money(report.crossCheck.signedExpenseSen)} = {money(report.crossCheck.expectedClosingTotalSen)}
          </p>
          <SignatureBlock report={report} />
        </div>
      </section>
      <section className="sheet sheet-detail" aria-label="Lembar 2: detail pengeluaran">
        <div className="doc-body narrow">
          <ExpenseDetailTable report={report} />
        </div>
      </section>
      <section className="sheet sheet-households" aria-label="Lembar 3: informasi iuran per kavling">
        <div className="doc-body narrow">
          <HouseholdStatusTable rows={report.householdStatuses} monthLabel={monthName} />
        </div>
      </section>
    </article>
  );
}

function HistoricalReportDocument({ report }: { report: HistoricalCashReportReady }) {
  const monthName = formatReportMonth(report.month);
  return (
    <article className="report-document report-lapkeu historical-report" aria-label={`Laporan Kas Historis ${monthName}`}>
      <section className="sheet sheet-summary" aria-label="Laporan historis">
        <div className="doc-body">
          <div className="doc-title">
            <p className="eyebrow">Arsip workbook lama</p>
            <h2>LAPORAN KAS HISTORIS</h2>
            <p>Periode : {formatReportDate(report.period.startDate)} - {formatReportDate(report.period.endDate)}</p>
          </div>
          <p className="historical-report-notice">{report.notice}</p>
          <table className="lap">
            <caption>Saldo Workbook</caption>
            <thead><tr><th scope="col">Akun</th><th scope="col" className="amt">Saldo Awal</th><th scope="col" className="amt">Penerimaan</th><th scope="col" className="amt">Pengeluaran</th><th scope="col" className="amt">Saldo Akhir</th></tr></thead>
            <tbody>
              {report.accounts.map((account) => (
                <tr key={account.accountKey}>
                  <th scope="row">{account.label}</th>
                  <td className="amt">{money(account.openingBalanceSen)}</td>
                  <td className="amt">{money(account.workbookIncomeSen)}</td>
                  <td className="amt">{money(account.workbookExpenseSen)}</td>
                  <td className="amt">{money(account.closingBalanceSen)}</td>
                </tr>
              ))}
              <tr className="total"><th scope="row">Total</th><td className="amt">{money(report.accounts.reduce((sum, row) => sum + row.openingBalanceSen, 0))}</td><td className="amt">{money(report.accounts.reduce((sum, row) => sum + row.workbookIncomeSen, 0))}</td><td className="amt">{money(report.accounts.reduce((sum, row) => sum + row.workbookExpenseSen, 0))}</td><td className="amt">{money(report.accounts.reduce((sum, row) => sum + row.closingBalanceSen, 0))}</td></tr>
            </tbody>
          </table>
          <HistoricalRowsTable caption="Penerimaan" rows={report.incomeRows} emptyText="Tidak ada penerimaan pada periode workbook ini." />
          <HistoricalRowsTable caption="Pengeluaran" rows={report.expenseRows} emptyText="Tidak ada pengeluaran pada periode workbook ini." />
          <HistoricalRowsTable caption="Pemindahan Dana Internal" rows={report.transferRows} emptyText="Tidak ada pemindahan dana pada periode workbook ini." transfer />
          <table className="lap detail long">
            <caption>Detail Pengeluaran Workbook</caption>
            <thead><tr><th scope="col" className="date">Tanggal</th><th scope="col">Keterangan</th><th scope="col" className="amt">Jumlah</th></tr></thead>
            <tbody>
              {report.expenseDetails.length === 0 && <tr className="empty"><td className="date" /><td colSpan={2}>Tidak ada detail pengeluaran pada periode workbook ini.</td></tr>}
              {report.expenseDetails.map((expense, index) => (
                <tr key={`${expense.detailDate ?? 'tanpa-tanggal'}-${index}`}>
                  <td className="date">{expense.detailDate ? detailDate(expense.detailDate) : '—'}</td>
                  <td>{expense.description}</td>
                  <td className="amt">{expense.amountSen === null ? '—' : money(expense.amountSen)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {report.verdict !== 'ready' && (
            <p className="crosscheck screen-only">Catatan review impor: {report.reviewCounts.flags} flag, {report.reviewCounts.unmatchedTransfers} transfer belum berpasangan, {report.reviewCounts.ambiguousTransfers} transfer ambigu. Angka tetap ditampilkan persis seperti workbook.</p>
          )}
        </div>
      </section>
    </article>
  );
}

function HistoricalRowsTable({ caption, rows, emptyText, transfer = false }: { caption: string; rows: HistoricalCashReportRow[]; emptyText: string; transfer?: boolean }) {
  return (
    <table className="lap">
      <caption>{caption}</caption>
      <thead><tr><th scope="col" className="no">No</th><th scope="col">Akun</th><th scope="col">Keterangan</th><th scope="col" className="amt">Jumlah</th></tr></thead>
      <tbody>
        {rows.length === 0 && <tr className="empty"><td className="no" /><td colSpan={3}>{emptyText}</td></tr>}
        {rows.map((row, index) => (
          <tr key={`${row.accountKey}-${row.transactionDate ?? 'periode'}-${index}`}>
            <td className="no">{index + 1}</td>
            <td>{row.accountLabel}{transfer && row.transferDirection ? ` (${row.transferDirection === 'in' ? 'masuk' : 'keluar'})` : ''}</td>
            <td>{row.transactionDate ? `${detailDate(row.transactionDate)} - ` : ''}{row.description}</td>
            <td className="amt">{money(row.amountSen)}</td>
          </tr>
        ))}
        <tr className="total"><th scope="row" colSpan={3}>Total {caption}</th><td className="amt">{money(rows.reduce((sum, row) => sum + row.amountSen, 0))}</td></tr>
      </tbody>
    </table>
  );
}

function ReportKop({ branding }: { branding: ReportReadyForRole['branding'] }) {
  return (
    <header className={`kop ${branding.hasLogoLeft ? 'has-left' : ''} ${branding.hasLogoRight ? 'has-right' : ''}`}>
      {branding.hasLogoLeft && <span className="kop-logo kop-logo-left"><img src="/api/settings/report-logo/left" alt="" /></span>}
      <p className="kop-text">{branding.kopLines.map((line) => <span key={line}>{line}</span>)}</p>
      {branding.hasLogoRight && <span className="kop-logo kop-logo-right"><img src="/api/settings/report-logo/right" alt="" /></span>}
    </header>
  );
}

function correctionText(description: string, reversal: boolean) {
  return `${description}${reversal ? ' (koreksi)' : ''}`;
}

function lineText(line: { label: string } | { label: string; description: string }) {
  return 'description' in line && line.description ? line.description : line.label;
}

function isReversalLine(line: object) {
  return 'entryKind' in line && line.entryKind === 'reversal';
}

function dayMonth(date: string) {
  const [, month, day] = date.split('-');
  return `${Number(day)}/${Number(month)}`;
}

function detailDate(date: string) {
  const [year, month, day] = date.split('-');
  const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
  return `${Number(day)}-${monthNames[Number(month) - 1]}-${year.slice(2)}`;
}

function AccountBalanceTable({ caption, rows, totalSen, totalLabel }: {
  caption: string;
  rows: MonthlyReportReady['openingBalances']['accounts'];
  totalSen: number;
  totalLabel: string;
}) {
  return (
    <table className="lap">
      <caption>{caption}</caption>
      <thead><tr><th scope="col" className="no left">No</th><th scope="col" className="left">Akun</th><th scope="col" className="amt left">Jumlah</th></tr></thead>
      <tbody>
        {rows.map((row, index) => (
          <tr key={row.accountId}><td className="no right">{index + 1}</td><td>{row.label}</td><td className="amt">{money(row.amountSen)}</td></tr>
        ))}
        <tr className="total"><th scope="row" colSpan={2}>{totalLabel}</th><td className="amt">{money(totalSen)}</td></tr>
      </tbody>
    </table>
  );
}

function ReceiptsTable({ caption, section, monthlyFeeSen, hideZero }: {
  caption: string;
  section: ReportAccountForRole;
  monthlyFeeSen: number;
  hideZero: boolean;
}) {
  const duesCount = monthlyFeeSen > 0 && section.receipts.duesSen >= monthlyFeeSen && section.receipts.duesSen % monthlyFeeSen === 0
    ? section.receipts.duesSen / monthlyFeeSen
    : null;
  const duesRows = [
    { key: 'dues', text: duesCount === null ? 'Iuran warga' : `Iuran warga (${formatRupiah(monthlyFeeSen)} x ${duesCount})`, amountSen: section.receipts.duesSen },
    { key: 'additional', text: 'Penambahan iuran (bayar lebih dari 1 bulan)', amountSen: section.receipts.additionalDuesSen },
    { key: 'unique', text: 'Kode unik transfer', amountSen: section.receipts.uniqueCodeSen }
  ].filter((row) => !hideZero || row.amountSen !== 0);
  const groups: Array<{ no: number; rows: Array<{ key: string; text: string; amountSen: number }> }> = [];
  if (duesRows.length > 0) {
    groups.push({ no: 1, rows: duesRows });
  }
  section.receipts.otherIncome.forEach((income, index) => {
    groups.push({
      no: groups.length + 1,
      rows: [{ key: `income-${index}`, text: correctionText(lineText(income), isReversalLine(income)), amountSen: income.amountSen }]
    });
  });
  section.receipts.paymentCorrections.forEach((correction, index) => {
    groups.push({
      no: groups.length + 1,
      rows: [{ key: `correction-${index}`, text: lineText(correction), amountSen: correction.amountSen }]
    });
  });

  return (
    <table className="lap">
      <caption>{caption}</caption>
      <thead><tr><th scope="col" className="no">No</th><th scope="col">Keterangan</th><th scope="col" className="amt">Jumlah</th></tr></thead>
      <tbody>
        {groups.length === 0 && <tr className="empty"><td className="no" /><td colSpan={2}>Tidak ada penerimaan pada periode ini.</td></tr>}
        {groups.map((group) => group.rows.map((row, index) => (
          <tr key={row.key}>
            <td className="no">{index === 0 ? group.no : ''}</td>
            <td>{row.text}</td>
            <td className="amt">{money(row.amountSen)}</td>
          </tr>
        )))}
        <tr className="total"><th scope="row" colSpan={2}>Total {caption}</th><td className="amt">{money(section.receipts.totalSen)}</td></tr>
      </tbody>
    </table>
  );
}

function ExpensesTable({ caption, section }: { caption: string; section: ReportAccountForRole }) {
  return (
    <table className="lap">
      <caption>{caption}</caption>
      <thead><tr><th scope="col" className="no">No</th><th scope="col">Keterangan</th><th scope="col" className="amt">Jumlah</th></tr></thead>
      <tbody>
        {section.expenses.byCategory.length === 0 && <tr className="empty"><td className="no" /><td colSpan={2}>Tidak ada pengeluaran pada periode ini.</td></tr>}
        {section.expenses.byCategory.map((category, categoryIndex) => {
          if (category.items.length === 1) {
            const item = category.items[0];
            return (
              <tr className="group" key={category.categoryName}>
                <td className="no">{categoryIndex + 1}</td>
                <th scope="row">{category.categoryName}</th>
                <td className="amt">{money(item.amountSen)}</td>
              </tr>
            );
          }
          return (
            <Fragment key={category.categoryName}>
              <tr className="group">
                <td className="no">{categoryIndex + 1}</td>
                <th scope="rowgroup">{category.categoryName}</th>
                <td className="amt" />
              </tr>
              {category.items.map((item, itemIndex) => {
                const description = lineText(item) || category.categoryName;
                return (
                  <tr key={`${category.categoryName}-${item.txDate}-${itemIndex}`}>
                    <td className="no" />
                    <td>{dayMonth(item.txDate)} - {correctionText(description, isReversalLine(item))}</td>
                    <td className="amt">{money(item.amountSen)}</td>
                  </tr>
                );
              })}
            </Fragment>
          );
        })}
        <tr className="total"><th scope="row" colSpan={2}>Total {caption}</th><td className="amt">{money(section.expenses.totalSen)}</td></tr>
      </tbody>
    </table>
  );
}

function TransfersTable({ report }: { report: ReportReadyForRole }) {
  return (
    <table className="lap">
      <caption>Pemindahan Dana</caption>
      <thead><tr><th scope="col" className="no">No</th><th scope="col">Keterangan</th><th scope="col" className="amt">Jumlah</th></tr></thead>
      <tbody>
        {report.transfers.length === 0 && <tr className="empty"><td className="no" /><td colSpan={2}>Tidak ada pemindahan dana pada periode ini.</td></tr>}
        {report.transfers.map((transfer, index) => {
          const description = 'description' in transfer && transfer.description ? transfer.description : ('label' in transfer ? transfer.label : 'Pemindahan dana');
          return (
            <tr key={`${transfer.txDate}-${index}`}>
              <td className="no">{index + 1}</td>
              <td>{dayMonth(transfer.txDate)} - {correctionText(description, isReversalLine(transfer))} ({transfer.fromLabel} → {transfer.toLabel})</td>
              <td className="amt">{money(transfer.amountSen)}</td>
            </tr>
          );
        })}
        <tr className="total"><th scope="row" colSpan={2}>Total Pemindahan Dana</th><td className="amt">{money(report.transfersTotalSen)}</td></tr>
      </tbody>
    </table>
  );
}

function SignatureBlock({ report }: { report: ReportReadyForRole }) {
  const signature = report.signature as { treasurerName?: string; deputyName?: string; chairmanName?: string; place: string; date: string };
  const showNames = 'treasurerName' in report.signature;
  const nameOrBlank = (name: string | undefined) => name || '(____________________)';
  return (
    <div className="sign">
      <p className="sign-place">{signature.place || '________________'}, {formatReportDate(signature.date)}</p>
      {showNames && (
        <>
          <div className="sign-row">
            <div><p>Bendahara</p><span aria-hidden="true" /><p>{nameOrBlank(signature.treasurerName)}</p></div>
            <div><p>Wakil Bendahara</p><span aria-hidden="true" /><p>{nameOrBlank(signature.deputyName)}</p></div>
          </div>
          <div className="sign-chair"><p>Menyetujui,<br />Ketua RT</p><span aria-hidden="true" /><p>{nameOrBlank(signature.chairmanName)}</p></div>
        </>
      )}
    </div>
  );
}

function ExpenseDetailTable({ report }: { report: ReportReadyForRole }) {
  const rows = report.expenseDetails;
  return (
    <table className="lap detail long">
      <caption>Detail Pengeluaran</caption>
      <thead><tr><th scope="col" className="date">Tanggal</th><th scope="col">Keterangan</th><th scope="col" className="amt">Jumlah</th></tr></thead>
      <tbody>
        {rows.length === 0 && <tr className="empty"><td className="date" /><td colSpan={2}>Tidak ada pengeluaran pada periode ini.</td></tr>}
        {rows.map((expense, index) => (
          <tr key={`${expense.txDate}-${index}`}>
            <td className="date">{detailDate(expense.txDate)}</td>
            <td>{correctionText(lineText(expense), isReversalLine(expense))}</td>
            <td className="amt">{money(expense.amountSen)}</td>
          </tr>
        ))}
        <tr className="total"><th scope="row" colSpan={2}>Total Pengeluaran</th><td className="amt">{money(report.expenseDetailsTotalSen)}</td></tr>
      </tbody>
    </table>
  );
}

function HouseholdStatusTable({ rows, monthLabel }: { rows: ReportReadyForRole['householdStatuses']; monthLabel: string }) {
  return (
    <table className="lap iuran long">
      <caption>Informasi Iuran Bulanan</caption>
      <thead><tr><th scope="col" className="kav">Kavling</th><th scope="col">{monthLabel.split(' ')[0]}</th><th scope="col">Sisa iuran s.d.<br />{monthLabel} (bulan)</th></tr></thead>
      <tbody>
        {rows.length === 0 && <tr className="empty"><td colSpan={3}>Belum ada data kavling.</td></tr>}
        {rows.map((household) => (
          <tr key={household.label}>
            <th scope="row">{household.label}</th>
            <td className={`status-${household.status === 'Sita bank' ? 'sita' : household.status.toLowerCase()}`}>{household.status}</td>
            <td className={household.remainingArrearsMonths > 0 ? 'n-due' : 'n-zero'}>{household.remainingArrearsMonths}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
