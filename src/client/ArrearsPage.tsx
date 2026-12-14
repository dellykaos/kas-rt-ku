import { useEffect, useRef, useState } from 'react';
import { api, ApiError, type ReminderRow, type RemindersResponse } from './api';
import {
  arrearsMonthLabels,
  arrearsOnlyAmountSen,
  formatMonthShort,
  formatReminderDate,
  importReminderNotice,
  logReminderThenOpen,
  reminderWarningText,
  splitReminderRows
} from './arrears-page';
import { formatRupiah } from '../shared/domain.js';

function todayString(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

export default function ArrearsPage({ readOnly = false }: { readOnly?: boolean } = {}) {
  const [date, setDate] = useState(todayString);
  const [result, setResult] = useState<RemindersResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notes, setNotes] = useState<Record<number, string>>({});
  const [manualWaLinks, setManualWaLinks] = useState<Record<number, string>>({});
  const [pendingIds, setPendingIds] = useState<Record<number, boolean>>({});
  const requestSequence = useRef(0);

  useEffect(() => {
    const sequence = ++requestSequence.current;
    setLoading(true);
    setError('');
    void api<RemindersResponse>(`/api/reminders?date=${encodeURIComponent(date)}`)
      .then((response) => {
        if (requestSequence.current === sequence) {
          setResult(response);
          setLoading(false);
        }
      })
      .catch((caught) => {
        if (requestSequence.current === sequence) {
          setResult(null);
          setError(caught instanceof ApiError ? caught.message : 'Daftar pengingat tidak dapat dimuat.');
          setLoading(false);
        }
      });
  }, [date]);

  async function handleReminderClick(row: ReminderRow) {
    if (pendingIds[row.household_id]) {
      return;
    }
    setPendingIds((current) => ({ ...current, [row.household_id]: true }));
    setNotes((current) => ({ ...current, [row.household_id]: '' }));
    setManualWaLinks((current) => ({ ...current, [row.household_id]: '' }));

    try {
      const outcome = await logReminderThenOpen(row, {
        confirmWarning: (message) => window.confirm(message),
        openBlank: () => window.open('', '_blank'),
        openUrl: (url) => window.open(url, '_blank', 'noopener'),
        logReminder: async (reminder) => {
          const response = await api<{ ok: boolean; created_at: string }>(`/api/households/${reminder.household_id}/reminders`, {
            method: 'POST',
            body: JSON.stringify({ kind: 'reminder', message: reminder.message })
          });
          return response.created_at;
        }
      });

      if (outcome.loggedAt) {
        setResult((current) => current ? {
          ...current,
          households: current.households.map((household) => household.household_id === row.household_id
            ? { ...household, last_reminded_at: outcome.loggedAt, warned_recently: true }
            : household)
        } : current);
      }

      const noteParts: string[] = [];
      if (outcome.logFailed) {
        noteParts.push(outcome.popupUncertain
          ? 'Catatan terakhir diingatkan gagal disimpan.'
          : 'Catatan terakhir diingatkan gagal disimpan, tetapi WhatsApp tetap dibuka.');
      }
      if (outcome.popupUncertain) {
        noteParts.push('WhatsApp mungkin sudah terbuka di tab baru. Jika tab baru tidak muncul, gunakan tautan Buka WA manual.');
        setManualWaLinks((current) => ({ ...current, [row.household_id]: row.wa_url ?? '' }));
      }
      if (noteParts.length > 0) {
        setNotes((current) => ({ ...current, [row.household_id]: noteParts.join(' ') }));
      }
    } finally {
      setPendingIds((current) => ({ ...current, [row.household_id]: false }));
    }
  }

  const rows = result?.households ?? [];
  const importNotice = result ? importReminderNotice(result.last_bank_import_at, todayString(), result) : null;
  const sections = splitReminderRows(rows);
  const totalActiveSen = sections.withArrears.reduce((total, row) => total + arrearsOnlyAmountSen(row), 0);

  return (
    <section className="page-section" aria-labelledby="tunggakan-title">
      <header className="page-heading">
        <p className="eyebrow">Tunggakan</p>
        <h1 id="tunggakan-title">Siapa yang perlu diingatkan lebih dulu?</h1>
        <p>Daftar diurutkan dari nominal tunggakan aktif terbesar. Tagihan yang sudah dibuka tetapi belum jatuh tempo dipisahkan sebagai tagihan berjalan, dan rumah tanpa tunggakan tampil di bagian tersendiri.</p>
      </header>

      {importNotice && (
        <div className="import-reminder-banner" role="status">
          <strong>Pengingat impor mutasi</strong>
          <span>{importNotice.message}</span>
          <span>{importNotice.lastImportText}</span>
        </div>
      )}

      <div className="panel arrears-controls" aria-label="Tanggal hitung tunggakan">
        <div className="field">
          <label htmlFor="arrears-date">Tanggal hitung</label>
          <input
            id="arrears-date"
            type="date"
            value={date}
            onChange={(event) => setDate(event.target.value)}
          />
        </div>
        <dl className="arrears-overview">
          <div>
            <dt>Total tunggakan aktif</dt>
            <dd>{formatRupiah(totalActiveSen)}</dd>
          </div>
          <div>
            <dt>Rumah menunggak</dt>
            <dd>{sections.withArrears.length}</dd>
          </div>
        </dl>
      </div>

      {error && <p className="form-error" role="alert">{error}</p>}
      {loading ? <p className="loading">Memuat daftar tunggakan…</p> : rows.length === 0 && !error ? (
        <div className="empty-panel">
          <span className="ledger-lines" aria-hidden="true" />
          <h2>Tidak ada tunggakan atau tagihan berjalan</h2>
          <p>Pada tanggal hitung ini tidak ada iuran yang perlu diingatkan.</p>
        </div>
      ) : (
        <>
          {sections.withArrears.length > 0 && (
            <div className="arrears-table-wrap">
              <table className="arrears-table">
                <thead>
                  <tr>
                    <th scope="col">Kavling</th>
                    <th scope="col">Nama KK</th>
                    <th scope="col">Bulan-bulan tunggakan</th>
                    <th scope="col" className="numeric-cell">Jumlah bulan</th>
                    <th scope="col" className="numeric-cell">Total Rp</th>
                    <th scope="col">Aksi</th>
                  </tr>
                </thead>
                {sections.withArrears.map((row) => (
                  <tbody key={row.household_id}>
                    <tr>
                      <td data-th="Kavling"><strong className="arrears-household-label">{row.household_label}</strong></td>
                      <td data-th="Nama KK">
                        {row.head_name}
                      </td>
                      <td data-th="Bulan-bulan tunggakan">
                        <div className="arrears-month-list">
                          {arrearsMonthLabels(row.arrears).map((label) => (
                            <span key={label.text} className={label.frozen ? 'is-frozen-month' : ''}>
                              {label.text}
                              {label.frozen && <em>beku</em>}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td data-th="Jumlah bulan" className="numeric-cell">{row.arrears.length} bulan</td>
                      <td data-th="Total Rp" className="numeric-cell">
                        <strong>{formatRupiah(arrearsOnlyAmountSen(row))}</strong>
                      </td>
                      <td data-th="Aksi">
                        <ReminderAction
                          row={row}
                          pending={pendingIds[row.household_id] === true}
                          readOnly={readOnly}
                          note={notes[row.household_id] ?? ''}
                          manualWaUrl={manualWaLinks[row.household_id] ?? ''}
                          onClick={() => void handleReminderClick(row)}
                        />
                      </td>
                    </tr>
                    {row.running && (
                      <tr className="running-row">
                        <td colSpan={6}>
                          <span className="running-label">Tagihan berjalan</span>
                          <span>{formatMonthShort(row.running.month)} — {formatRupiah(row.running.amount_sen)}</span>
                        </td>
                      </tr>
                    )}
                  </tbody>
                ))}
              </table>
            </div>
          )}

          {sections.runningOnly.length > 0 && (
            <section className="running-due-section" aria-labelledby="running-due-title">
              <div className="running-due-heading">
                <h2 id="running-due-title">Tagihan berjalan belum lunas</h2>
                <p>Rumah-rumah ini tidak memiliki tunggakan aktif, tetapi iuran yang sedang berjalan belum tercatat lunas.</p>
              </div>
              <div className="running-due-list">
                {sections.runningOnly.map((row) => (
                  <article className="running-due-card" key={row.household_id}>
                    <header>
                      <div>
                        <strong className="arrears-household-label">{row.household_label}</strong>
                        <span>{row.head_name}</span>
                      </div>
                      <dl>
                        <dt>{row.running ? formatMonthShort(row.running.month) : 'Tagihan berjalan'}</dt>
                        <dd>{row.running ? formatRupiah(row.running.amount_sen) : formatRupiah(0)}</dd>
                      </dl>
                    </header>
                    <ReminderAction
                      row={row}
                      pending={pendingIds[row.household_id] === true}
                      readOnly={readOnly}
                      note={notes[row.household_id] ?? ''}
                      manualWaUrl={manualWaLinks[row.household_id] ?? ''}
                      onClick={() => void handleReminderClick(row)}
                    />
                  </article>
                ))}
              </div>
            </section>
          )}
        </>
      )}
    </section>
  );
}

function ReminderAction({ row, pending, readOnly, note, manualWaUrl, onClick }: {
  row: ReminderRow;
  pending: boolean;
  readOnly: boolean;
  note: string;
  manualWaUrl: string;
  onClick: () => void;
}) {
  const warning = reminderWarningText(row);
  if (readOnly) {
    return null;
  }
  return (
    <div className="reminder-action">
      <div className="reminder-action-row">
        <button
          className="primary-button reminder-button"
          type="button"
          disabled={!row.wa_url || pending}
          onClick={onClick}
        >
          {pending ? 'Memproses…' : 'Ingatkan'}
        </button>
        {!row.wa_url && <span className="no-wa-badge">Tanpa WA</span>}
      </div>
      <span className="last-reminded">
        {row.last_reminded_at ? `Terakhir diingatkan ${formatReminderDate(row.last_reminded_at)}` : 'Belum pernah diingatkan'}
      </span>
      {warning && <span className="reminder-warning">{warning}</span>}
      {note && <span className="reminder-note" role="status">{note}</span>}
      {manualWaUrl && (
        <a className="manual-wa-link" href={manualWaUrl} target="_blank" rel="noopener noreferrer">
          Buka WA manual
        </a>
      )}
    </div>
  );
}
