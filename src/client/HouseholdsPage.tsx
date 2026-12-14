import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, ApiError, type Household, type HouseholdImportResult, type HouseholdMonthlyHistoryResponse, type HouseholdMonthlyHistoryStatus, type HouseStatus } from './api';
import { emptyHouseholdForm, householdPayloadFromForm, householdToForm, type HouseholdFormValues } from './household-form';
import { statusAt } from '../shared/domain.js';

type StatusDraft = {
  status: HouseStatus;
  effective_month: string;
};


type MonthlyHistoryState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'loaded'; rows: HouseholdMonthlyHistoryResponse['history'] };

const monthlyHistoryLabels: Record<HouseholdMonthlyHistoryStatus, string> = {
  paid_historical: 'Lunas menurut rekap',
  unpaid: 'Belum bayar menurut rekap',
  vacant_not_billed: 'Kosong tidak ditagih',
  pre_occupancy_not_billed: 'Sebelum hunian tidak ditagih'
};

const statusLabels: Record<HouseStatus, string> = {
  dihuni: 'Dihuni',
  kosong: 'Kosong berpemilik',
  disita: 'Disita bank'
};

function currentMonth(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

export default function HouseholdsPage({ focusHouseholdId, readOnly = false }: { focusHouseholdId?: number; readOnly?: boolean } = {}) {
  const [households, setHouseholds] = useState<Household[]>([]);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState<HouseholdFormValues>(emptyHouseholdForm);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [statusDrafts, setStatusDrafts] = useState<Record<number, StatusDraft>>({});
  const [csv, setCsv] = useState('');
  const [importResult, setImportResult] = useState<HouseholdImportResult | null>(null);
  const [monthlyHistory, setMonthlyHistory] = useState<Record<number, MonthlyHistoryState>>({});
  const [openHistoryId, setOpenHistoryId] = useState<number | null>(null);
  const [openStatusId, setOpenStatusId] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [pending, setPending] = useState(false);

  const focusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    void loadHouseholds();
  }, []);

  useEffect(() => {
    if (!loading && focusRef.current) {
      focusRef.current.scrollIntoView({ block: 'center' });
    }
  }, [loading, focusHouseholdId]);

  async function loadHouseholds() {
    setLoading(true);
    try {
      setHouseholds(await api<Household[]>('/api/households'));
      setError('');
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Daftar kavling tidak dapat dimuat.');
    } finally {
      setLoading(false);
    }
  }

  function updateForm(field: keyof HouseholdFormValues, value: string) {
    setForm((current) => ({ ...current, [field]: value }));
  }

  function resetForm() {
    setForm(emptyHouseholdForm);
    setEditingId(null);
  }


  async function toggleMonthlyHistory(household: Household) {
    const nextOpen = openHistoryId === household.id ? null : household.id;
    setOpenHistoryId(nextOpen);
    if (nextOpen === null || monthlyHistory[household.id]) return;
    setMonthlyHistory((current) => ({ ...current, [household.id]: { status: 'loading' } }));
    try {
      const response = await api<HouseholdMonthlyHistoryResponse>(`/api/households/${household.id}/history`);
      setMonthlyHistory((current) => ({ ...current, [household.id]: { status: 'loaded', rows: response.history } }));
    } catch (caught) {
      setMonthlyHistory((current) => ({
        ...current,
        [household.id]: {
          status: 'error',
          message: caught instanceof ApiError ? caught.message : 'Riwayat rekap tidak dapat dimuat.'
        }
      }));
    }
  }

  function toggleStatusForm(household: Household) {
    setOpenStatusId((current) => current === household.id ? null : household.id);
  }

  async function submitHousehold(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = householdPayloadFromForm(form);
    if (!parsed.ok) {
      setError(parsed.error);
      setMessage('');
      return;
    }

    setPending(true);
    setError('');
    setMessage('');
    try {
      if (editingId === null) {
        await api<Household>('/api/households', { method: 'POST', body: JSON.stringify(parsed.payload) });
        setMessage('Kavling baru tersimpan.');
      } else {
        await api<Household>(`/api/households/${editingId}`, { method: 'PUT', body: JSON.stringify(parsed.payload) });
        setMessage('Perubahan kavling tersimpan.');
      }
      resetForm();
      await loadHouseholds();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Kavling tidak dapat disimpan.');
    } finally {
      setPending(false);
    }
  }

  async function removeHousehold(household: Household) {
    if (!window.confirm(`Hapus kavling ${household.label}? Riwayat statusnya ikut terhapus.`)) {
      return;
    }
    setError('');
    setMessage('');
    try {
      await api(`/api/households/${household.id}`, { method: 'DELETE' });
      if (editingId === household.id) {
        resetForm();
      }
      setMessage(`Kavling ${household.label} dihapus.`);
      await loadHouseholds();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Kavling tidak dapat dihapus.');
    }
  }

  function statusDraftFor(household: Household): StatusDraft {
    return statusDrafts[household.id] ?? { status: 'dihuni', effective_month: currentMonth() };
  }

  function updateStatusDraft(household: Household, patch: Partial<StatusDraft>) {
    setStatusDrafts((current) => ({
      ...current,
      [household.id]: { ...statusDraftFor(household), ...patch }
    }));
  }

  async function submitStatusChange(event: FormEvent<HTMLFormElement>, household: Household) {
    event.preventDefault();
    setError('');
    setMessage('');
    try {
      await api<Household>(`/api/households/${household.id}/status-changes`, {
        method: 'POST',
        body: JSON.stringify(statusDraftFor(household))
      });
      setMessage(`Status kavling ${household.label} tersimpan.`);
      await loadHouseholds();
      setOpenStatusId((current) => current === household.id ? null : current);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Perubahan status tidak dapat disimpan.');
    }
  }

  async function importHouseholds(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError('');
    setMessage('');
    setImportResult(null);
    try {
      const result = await api<HouseholdImportResult>('/api/households/import', {
        method: 'POST',
        body: JSON.stringify({ csv })
      });
      setImportResult(result);
      setMessage(`Impor selesai: ${result.accepted_count} baris diterima, ${result.rejected_count} ditolak.`);
      await loadHouseholds();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'CSV tidak dapat diimpor.');
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="page-section" aria-labelledby="rumah-title">
      <header className="page-heading">
        <p className="eyebrow">Rumah</p>
        <h1 id="rumah-title">Data kavling dan status penghunian</h1>
        <p>Nomor rumah memakai angka di bawah 100 dengan huruf opsional A sampai I. Status disita menghentikan tagihan mulai bulan berlakunya.</p>
      </header>

      {!readOnly && (
      <div className="household-layout">
        <section className="panel" aria-labelledby="form-kavling-title">
          <h2 id="form-kavling-title">{editingId === null ? 'Tambah kavling' : 'Ubah kavling'}</h2>
          <form className="settings-form" onSubmit={submitHousehold}>
            <div className="field-grid two">
              <div className="field">
                <label htmlFor="house_number">Nomor rumah</label>
                <input id="house_number" inputMode="numeric" value={form.house_number} onChange={(event) => updateForm('house_number', event.target.value)} required />
              </div>
              <div className="field">
                <label htmlFor="house_letter">Huruf (opsional)</label>
                <input id="house_letter" maxLength={1} value={form.house_letter} onChange={(event) => updateForm('house_letter', event.target.value.toUpperCase())} placeholder="A–I" />
              </div>
            </div>
            <div className="field">
              <label htmlFor="head_name">Nama kepala keluarga / pemilik</label>
              <input id="head_name" value={form.head_name} onChange={(event) => updateForm('head_name', event.target.value)} required />
            </div>
            <div className="field">
              <label htmlFor="wa_phone">Nomor WA pemilik (opsional)</label>
              <input id="wa_phone" inputMode="tel" value={form.wa_phone} onChange={(event) => updateForm('wa_phone', event.target.value)} />
            </div>
            <div className="field-grid two">
              <div className="field">
                <label htmlFor="billing_start_month">Bulan mulai iuran</label>
                <input id="billing_start_month" type="month" value={form.billing_start_month} onChange={(event) => updateForm('billing_start_month', event.target.value)} required />
              </div>
              <div className="field">
                <label htmlFor="opening_arrears_months">Saldo awal tunggakan (bulan)</label>
                <input id="opening_arrears_months" inputMode="numeric" value={form.opening_arrears_months} onChange={(event) => updateForm('opening_arrears_months', event.target.value)} required />
              </div>
            </div>
            <div className="button-row">
              <button className="primary-button" type="submit" disabled={pending}>{pending ? 'Menyimpan…' : editingId === null ? 'Simpan kavling' : 'Simpan perubahan'}</button>
              {editingId !== null && <button className="quiet-button" type="button" onClick={resetForm}>Batal ubah</button>}
            </div>
          </form>
        </section>

        <section className="panel" aria-labelledby="import-title">
          <h2 id="import-title">Impor CSV awal</h2>
          <p className="field-help">Kolom: nomor, nama KK, WA, bulan mulai iuran, saldo awal tunggakan. Baris duplikat atau tidak valid ditolak dengan alasan.</p>
          <form className="settings-form" onSubmit={importHouseholds}>
            <div className="field">
              <label htmlFor="csv_file">Pilih file CSV</label>
              <input id="csv_file" type="file" accept=".csv,text/csv" onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) {
                  void file.text().then(setCsv);
                }
              }} />
            </div>
            <div className="field">
              <label htmlFor="csv_text">Isi CSV</label>
              <textarea id="csv_text" rows={7} value={csv} onChange={(event) => setCsv(event.target.value)} placeholder={'nomor,nama KK,WA,bulan mulai iuran,saldo awal tunggakan\n6A,Kepala Fiktif,0812…,2026-09,0'} required />
            </div>
            <button className="primary-button" type="submit" disabled={pending}>{pending ? 'Mengimpor…' : 'Impor daftar kavling'}</button>
          </form>
          {importResult && (
            <div className="import-result" role="status">
              <strong>{importResult.accepted_count} diterima, {importResult.rejected_count} ditolak</strong>
              {importResult.rejected.length > 0 && (
                <ul>
                  {importResult.rejected.map((row) => <li key={row.row_number}>Baris {row.row_number}: {row.reason}</li>)}
                </ul>
              )}
            </div>
          )}
        </section>
      </div>
      )}

      {error && <p className="form-error" role="alert">{error}</p>}
      {message && <p className="form-success" role="status">{message}</p>}

      <section className="panel household-list-panel" aria-labelledby="daftar-kavling-title">
        <h2 id="daftar-kavling-title">Daftar kavling</h2>
        {loading ? <p className="loading">Memuat daftar kavling…</p> : households.length === 0 ? (
          <p className="field-help">Belum ada kavling. Tambahkan lewat form atau impor CSV awal.</p>
        ) : (
          <div className="household-list">
            {households.map((household) => {
              const changes = household.status_changes.map((row) => ({ status: row.status, effectiveMonth: row.effective_month }));
              const activeStatus = statusAt(changes, currentMonth());
              const draft = statusDraftFor(household);
              const historyState = monthlyHistory[household.id];
              return (
                <article
                  className={focusHouseholdId === household.id ? 'household-card household-card-focused' : 'household-card'}
                  key={household.id}
                  ref={focusHouseholdId === household.id ? (node) => { focusRef.current = node; } : undefined}
                >
                  <header>
                    <div>
                      <span className="household-label">{household.label}</span>
                      <span className="unique-code">Kode unik {String(household.unique_code).padStart(3, '0')}</span>
                    </div>
                    <span className={`status-pill status-${activeStatus}`}>{statusLabels[activeStatus]}</span>
                  </header>
                  <div className="household-body">
                    <dl className="household-facts">
                      <div className="fact-name"><dt>Nama</dt><dd>{household.head_name}</dd></div>
                      <div><dt>WA</dt><dd>{household.wa_phone ?? '—'}</dd></div>
                      <div><dt>Mulai iuran</dt><dd>{household.billing_start_month}</dd></div>
                      <div><dt>Tunggakan awal</dt><dd>{household.opening_arrears_months} bulan</dd></div>
                    </dl>

                    <div className="status-history">
                      <h3>Riwayat status</h3>
                      {household.status_changes.length === 0 ? <p>Belum ada perubahan; default dihuni.</p> : (
                        <ol>
                          {household.status_changes.map((change) => (
                            <li key={change.id}>{change.effective_month}: {statusLabels[change.status]}</li>
                          ))}
                        </ol>
                      )}
                    </div>
                  </div>

                  <div className="card-footer">
                    <div className="group">
                      <button
                        className="quiet-button"
                        type="button"
                        aria-expanded={openHistoryId === household.id}
                        aria-controls={`monthly-history-panel-${household.id}`}
                        onClick={() => void toggleMonthlyHistory(household)}
                      >
                        {openHistoryId === household.id ? 'Tutup riwayat rekap' : 'Lihat riwayat rekap'}
                      </button>
                      {!readOnly && (
                        <button
                          className="quiet-button"
                          type="button"
                          aria-expanded={openStatusId === household.id}
                          aria-controls={`status-form-panel-${household.id}`}
                          onClick={() => toggleStatusForm(household)}
                        >
                          Catat perubahan status
                        </button>
                      )}
                    </div>
                    {!readOnly && (
                      <div className="group">
                        <button className="quiet-button" type="button" onClick={() => {
                          setForm(householdToForm(household));
                          setEditingId(household.id);
                          window.scrollTo({ top: 0, behavior: 'smooth' });
                        }}>Ubah</button>
                        <button className="danger-button" type="button" onClick={() => void removeHousehold(household)}>Hapus</button>
                      </div>
                    )}
                  </div>

                  {openHistoryId === household.id && (
                    <div className="card-disclosure monthly-history-panel" id={`monthly-history-panel-${household.id}`}>
                      <h3>Riwayat rekap bulanan</h3>
                      <p className="monthly-history-label">riwayat dari rekap, bukan kas</p>
                      {!historyState || historyState.status === 'loading' ? (
                        <p className="loading">Memuat riwayat rekap…</p>
                      ) : historyState.status === 'error' ? (
                        <p className="form-error" role="alert">{historyState.message}</p>
                      ) : historyState.rows.length === 0 ? (
                        <p>Belum ada riwayat rekap untuk kavling ini. Ketiadaan data bukan status belum bayar.</p>
                      ) : (
                        <ol>
                          {historyState.rows.map((row) => (
                            <li key={row.bill_month}>
                              <span>{row.bill_month}</span>
                              <strong className={`history-status history-${row.semantic_status}`}>{monthlyHistoryLabels[row.semantic_status]}</strong>
                            </li>
                          ))}
                        </ol>
                      )}
                    </div>
                  )}

                  {!readOnly && (
                    <form
                      className="card-disclosure status-form"
                      id={`status-form-panel-${household.id}`}
                      hidden={openStatusId !== household.id}
                      onSubmit={(event) => void submitStatusChange(event, household)}
                    >
                      <label>
                        Status baru
                        <select value={draft.status} onChange={(event) => updateStatusDraft(household, { status: event.target.value as HouseStatus })}>
                          <option value="dihuni">Dihuni</option>
                          <option value="kosong">Kosong berpemilik</option>
                          <option value="disita">Disita bank</option>
                        </select>
                      </label>
                      <label>
                        Berlaku mulai
                        <input type="month" value={draft.effective_month} onChange={(event) => updateStatusDraft(household, { effective_month: event.target.value })} required />
                      </label>
                      <button className="quiet-button" type="submit">Tambah status</button>
                    </form>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>
    </section>
  );
}
