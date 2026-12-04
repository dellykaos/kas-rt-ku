import { useEffect, useRef, useState } from 'react';
import { api, ApiError, type ArrearsResponse } from './api';
import { allArrearsFrozen, arrearsMonthLabels, formatMonthShort } from './arrears-page';
import { formatRupiah } from '../shared/domain.js';

function todayString(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

export default function ArrearsPage() {
  const [date, setDate] = useState(todayString);
  const [result, setResult] = useState<ArrearsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const requestSequence = useRef(0);

  useEffect(() => {
    const sequence = ++requestSequence.current;
    setLoading(true);
    setError('');
    void api<ArrearsResponse>(`/api/arrears?date=${encodeURIComponent(date)}`)
      .then((response) => {
        if (requestSequence.current === sequence) {
          setResult(response);
          setLoading(false);
        }
      })
      .catch((caught) => {
        if (requestSequence.current === sequence) {
          setResult(null);
          setError(caught instanceof ApiError ? caught.message : 'Daftar tunggakan tidak dapat dimuat.');
          setLoading(false);
        }
      });
  }, [date]);

  const rows = result?.households ?? [];
  const totalActiveSen = rows.reduce((total, row) => total + row.total_amount_sen, 0);

  return (
    <section className="page-section" aria-labelledby="tunggakan-title">
      <div className="page-heading">
        <p className="eyebrow">Tunggakan</p>
        <h1 id="tunggakan-title">Siapa yang perlu diingatkan lebih dulu?</h1>
        <p>Daftar diurutkan dari nominal tunggakan aktif terbesar. Tagihan yang sudah dibuka tetapi belum jatuh tempo dipisahkan sebagai tagihan berjalan; bulan bertanda beku adalah riwayat pra-sita dan tidak masuk total aktif.</p>
      </div>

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
            <dd>{rows.length}</dd>
          </div>
        </dl>
      </div>

      {error && <p className="form-error" role="alert">{error}</p>}
      {loading ? <p className="loading">Memuat daftar tunggakan…</p> : rows.length === 0 && !error ? (
        <div className="empty-panel">
          <span className="ledger-lines" aria-hidden="true" />
          <h2>Tidak ada rumah menunggak</h2>
          <p>Pada tanggal hitung ini tidak ada iuran yang sudah lewat jatuh tempo dan belum lunas.</p>
        </div>
      ) : rows.length > 0 && (
        <div className="arrears-table-wrap">
          <table className="arrears-table">
            <thead>
              <tr>
                <th scope="col">Kavling</th>
                <th scope="col">Nama KK</th>
                <th scope="col">Bulan-bulan tunggakan</th>
                <th scope="col" className="numeric-cell">Jumlah bulan</th>
                <th scope="col" className="numeric-cell">Total Rp</th>
              </tr>
            </thead>
            {rows.map((row) => {
              const frozen = allArrearsFrozen(row.arrears);
              return (
                <tbody key={row.household_id} className={frozen ? 'is-frozen' : ''}>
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
                    <td data-th="Jumlah bulan" className="numeric-cell">{row.arrears_months} bulan</td>
                    <td data-th="Total Rp" className="numeric-cell">
                      <strong>{formatRupiah(row.total_amount_sen)}</strong>
                      {frozen && <span className="frozen-note">Tidak dihitung aktif</span>}
                    </td>
                  </tr>
                  {row.running && (
                    <tr className="running-row">
                      <td colSpan={5}>
                        <span className="running-label">Tagihan berjalan</span>
                        <span>{formatMonthShort(row.running.month)} — {formatRupiah(row.running.amount_sen)}</span>
                      </td>
                    </tr>
                  )}
                </tbody>
              );
            })}
          </table>
        </div>
      )}
    </section>
  );
}
