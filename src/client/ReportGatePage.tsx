import { useEffect, useState } from 'react';
import { api, ApiError, type CashOpeningResponse } from './api';

export default function ReportGatePage({ onOpenSettings }: { onOpenSettings: () => void }) {
  const [opening, setOpening] = useState<CashOpeningResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  async function loadOpening() {
    setLoading(true);
    setError('');
    try {
      setOpening(await api<CashOpeningResponse>('/api/cash-opening'));
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Status pembukuan kas tidak dapat dimuat.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadOpening();
  }, []);

  if (loading) {
    return <section className="page-section"><p className="loading">Memuat status laporan…</p></section>;
  }

  if (error) {
    return (
      <section className="page-section">
        <div className="empty-panel">
          <span className="ledger-lines" aria-hidden="true" />
          <h1>Laporan tidak dapat dimuat</h1>
          <p className="form-error" role="alert">{error}</p>
          <div className="button-row"><button className="quiet-button" type="button" onClick={() => void loadOpening()}>Coba lagi</button></div>
        </div>
      </section>
    );
  }

  if (opening?.status !== 'confirmed') {
    return (
      <section className="page-section">
        <div className="empty-panel">
          <span className="ledger-lines" aria-hidden="true" />
          <p className="eyebrow">Laporan</p>
          <h1>Saldo awal kas belum ditetapkan</h1>
          <p>Laporan diblokir agar tidak menampilkan saldo Rp0 palsu. Tetapkan bulan buku pertama serta saldo Rekening BCA dan Cash di Pengaturan terlebih dahulu.</p>
          <div className="button-row">
            <button className="primary-button" type="button" onClick={onOpenSettings}>Buka Pengaturan</button>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className="page-section">
      <div className="empty-panel">
        <span className="ledger-lines" aria-hidden="true" />
        <p className="eyebrow">Laporan</p>
        <h1>Laporan bulanan sedang disiapkan</h1>
        <p>Pembukuan kas sudah terbuka. Halaman laporan 10 bagian dan PDF akan dibangun pada fase berikutnya; catat transaksi kas melalui halaman Kas.</p>
      </div>
    </section>
  );
}
