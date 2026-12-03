import { useEffect, useState, type FormEvent } from 'react';
import { api, ApiError, type Settings } from './api';
import { formatRupiah } from '../shared/domain.js';

type AuthState = 'loading' | 'setup' | 'login' | 'authenticated';
type PageKey = 'rumah' | 'pembayaran' | 'tunggakan' | 'pengaturan';

const pages: Array<{ key: PageKey; label: string }> = [
  { key: 'rumah', label: 'Rumah' },
  { key: 'pembayaran', label: 'Pembayaran' },
  { key: 'tunggakan', label: 'Tunggakan' },
  { key: 'pengaturan', label: 'Pengaturan' }
];

export default function App() {
  const [authState, setAuthState] = useState<AuthState>('loading');
  const [page, setPage] = useState<PageKey>('rumah');

  useEffect(() => {
    async function restoreAuth() {
      try {
        const setup = await api<{ needsSetup: boolean }>('/api/auth/setup');
        if (setup.needsSetup) {
          setAuthState('setup');
          return;
        }
        await api<{ username: string }>('/api/auth/session');
        setAuthState('authenticated');
      } catch {
        setAuthState('login');
      }
    }
    void restoreAuth();
  }, []);

  if (authState === 'loading') {
    return <main className="auth-shell"><p className="loading">Memuat Kas RT-ku…</p></main>;
  }

  if (authState === 'setup' || authState === 'login') {
    return <AuthScreen mode={authState} onAuthenticated={() => setAuthState('authenticated')} />;
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">RT</span>
          <div>
            <strong>Kas RT-ku</strong>
            <span>Buku iuran bendahara</span>
          </div>
        </div>
        <button
          className="quiet-button"
          type="button"
          onClick={() => {
            void api('/api/auth/logout', { method: 'POST' }).finally(() => setAuthState('login'));
          }}
        >
          Keluar
        </button>
      </header>

      <main className="page-canvas">
        {page === 'rumah' && <PlaceholderPage
          title="Rumah"
          question="Kavling mana yang aktif ditagih?"
          body="Daftar kavling, pemilik, nomor WA, status dihuni/kosong/disita, dan impor CSV akan hadir pada tahap data rumah."
        />}
        {page === 'pembayaran' && <PlaceholderPage
          title="Pembayaran"
          question="Iuran bulan apa yang baru dibayar?"
          body="Form tandai lunas manual akan mencatat akun BCA atau Cash, mempratinjau alokasi bulan, dan menyimpan entri tanpa menghapus riwayat."
        />}
        {page === 'tunggakan' && <PlaceholderPage
          title="Tunggakan"
          question="Siapa yang perlu diingatkan lebih dulu?"
          body="Daftar tunggakan akan diurutkan dari nominal terbesar dan memisahkan tagihan berjalan yang belum jatuh tempo."
        />}
        {page === 'pengaturan' && <SettingsPage />}
      </main>

      <nav className="bottom-nav" aria-label="Navigasi utama">
        {pages.map((item) => (
          <button
            key={item.key}
            type="button"
            className={page === item.key ? 'active' : ''}
            onClick={() => setPage(item.key)}
          >
            {item.label}
          </button>
        ))}
      </nav>
    </div>
  );
}

function AuthScreen({ mode, onAuthenticated }: { mode: 'setup' | 'login'; onAuthenticated: () => void }) {
  const [passphrase, setPassphrase] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const isSetup = mode === 'setup';

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError('');
    try {
      await api(`/api/auth/${isSetup ? 'setup' : 'login'}`, {
        method: 'POST',
        body: JSON.stringify({ passphrase })
      });
      onAuthenticated();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Tidak dapat terhubung ke server.');
    } finally {
      setPending(false);
    }
  }

  return (
    <main className="auth-shell">
      <section className="auth-card" aria-labelledby="auth-title">
        <span className="brand-mark large" aria-hidden="true">RT</span>
        <p className="eyebrow">Kas RT-ku</p>
        <h1 id="auth-title">{isSetup ? 'Buat passphrase bendahara' : 'Masuk sebagai bendahara'}</h1>
        <p className="auth-copy">
          {isSetup
            ? 'Satu passphrase dipakai untuk menjaga data iuran di perangkat ini. Minimal 8 karakter.'
            : 'Masukkan passphrase bendahara untuk membuka buku kas.'}
        </p>
        <form onSubmit={submit}>
          <label htmlFor="passphrase">Passphrase</label>
          <input
            id="passphrase"
            type="password"
            value={passphrase}
            minLength={isSetup ? 8 : 1}
            autoComplete={isSetup ? 'new-password' : 'current-password'}
            onChange={(event) => setPassphrase(event.target.value)}
            required
          />
          {error && <p className="form-error" role="alert">{error}</p>}
          <button className="primary-button" type="submit" disabled={pending}>
            {pending ? 'Memproses…' : isSetup ? 'Simpan passphrase' : 'Masuk'}
          </button>
        </form>
      </section>
    </main>
  );
}

function PlaceholderPage({ title, question, body }: { title: string; question: string; body: string }) {
  return (
    <section className="page-section" aria-labelledby={`${title}-title`}>
      <div className="page-heading">
        <p className="eyebrow">{title}</p>
        <h1 id={`${title}-title`}>{question}</h1>
      </div>
      <div className="empty-panel">
        <span className="ledger-lines" aria-hidden="true" />
        <h2>Modul sedang disiapkan</h2>
        <p>{body}</p>
      </div>
    </section>
  );
}

function SettingsPage() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [form, setForm] = useState<Record<string, string>>({});
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);

  useEffect(() => {
    api<Settings>('/api/settings')
      .then((result) => {
        setSettings(result);
        setForm(settingsToForm(result));
      })
      .catch((caught) => setError(caught instanceof ApiError ? caught.message : 'Pengaturan gagal dimuat.'));
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setMessage('');
    setError('');
    try {
      const monthlyRupiah = Number(form.monthly_fee_rupiah.replace(/\D/g, ''));
      const payload: Settings = {
        billing_open_day: Number(form.billing_open_day),
        due_day: Number(form.due_day),
        book_cutoff_day: Number(form.book_cutoff_day),
        monthly_fee_sen: monthlyRupiah * 100,
        bca_account_no: form.bca_account_no,
        bca_account_name: form.bca_account_name,
        treasurer_name: form.treasurer_name,
        deputy_name: form.deputy_name,
        wa_reminder_template: form.wa_reminder_template
      };
      const saved = await api<Settings>('/api/settings', {
        method: 'PUT',
        body: JSON.stringify(payload)
      });
      setSettings(saved);
      setForm(settingsToForm(saved));
      setMessage('Pengaturan tersimpan.');
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Pengaturan gagal disimpan.');
    } finally {
      setPending(false);
    }
  }

  function update(key: string, value: string) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  if (!settings) {
    return <section className="page-section"><p className="loading">Memuat pengaturan…</p>{error && <p className="form-error">{error}</p>}</section>;
  }

  return (
    <section className="page-section settings-page" aria-labelledby="settings-title">
      <div className="page-heading">
        <p className="eyebrow">Pengaturan</p>
        <h1 id="settings-title">Aturan buku kas RT</h1>
        <p>
          Iuran bulanan saat ini <strong>{formatRupiah(settings.monthly_fee_sen)}</strong>.
        </p>
      </div>

      <form className="settings-form" onSubmit={submit}>
        <fieldset>
          <legend>Siklus penagihan</legend>
          <div className="field-grid three">
            <NumberField label="Tanggal buka iuran" id="billing_open_day" value={form.billing_open_day} onChange={update} min={1} max={28} />
            <NumberField label="Tanggal jatuh tempo" id="due_day" value={form.due_day} onChange={update} min={1} max={28} />
            <NumberField label="Tanggal tutup buku" id="book_cutoff_day" value={form.book_cutoff_day} onChange={update} min={1} max={28} />
          </div>
        </fieldset>

        <fieldset>
          <legend>Iuran dan rekening</legend>
          <label htmlFor="monthly_fee_rupiah">Iuran bulanan (Rp)</label>
          <input
            id="monthly_fee_rupiah"
            inputMode="numeric"
            value={form.monthly_fee_rupiah}
            onChange={(event) => update('monthly_fee_rupiah', event.target.value)}
            required
          />
          <p className="field-help">Tersimpan sebagai integer sen. Nilai saat ini: {formatRupiah(settings.monthly_fee_sen)}</p>
          <div className="field-grid two">
            <TextField label="Nomor rekening BCA" id="bca_account_no" value={form.bca_account_no} onChange={update} />
            <TextField label="Nama pemilik rekening" id="bca_account_name" value={form.bca_account_name} onChange={update} />
          </div>
        </fieldset>

        <fieldset>
          <legend>Pengurus dan pengingat</legend>
          <div className="field-grid two">
            <TextField label="Nama bendahara" id="treasurer_name" value={form.treasurer_name} onChange={update} />
            <TextField label="Nama wakil bendahara" id="deputy_name" value={form.deputy_name} onChange={update} />
          </div>
          <label htmlFor="wa_reminder_template">Template pengingat WA</label>
          <textarea
            id="wa_reminder_template"
            rows={5}
            value={form.wa_reminder_template}
            onChange={(event) => update('wa_reminder_template', event.target.value)}
          />
        </fieldset>

        {error && <p className="form-error" role="alert">{error}</p>}
        {message && <p className="form-success" role="status">{message}</p>}
        <button className="primary-button" type="submit" disabled={pending}>{pending ? 'Menyimpan…' : 'Simpan pengaturan'}</button>
      </form>
    </section>
  );
}

function settingsToForm(settings: Settings): Record<string, string> {
  return {
    billing_open_day: String(settings.billing_open_day),
    due_day: String(settings.due_day),
    book_cutoff_day: String(settings.book_cutoff_day),
    monthly_fee_rupiah: String(settings.monthly_fee_sen / 100),
    bca_account_no: settings.bca_account_no,
    bca_account_name: settings.bca_account_name,
    treasurer_name: settings.treasurer_name,
    deputy_name: settings.deputy_name,
    wa_reminder_template: settings.wa_reminder_template
  };
}

function NumberField({ label, id, value, onChange, min, max }: {
  label: string;
  id: string;
  value: string;
  onChange: (key: string, value: string) => void;
  min: number;
  max: number;
}) {
  return (
    <span className="field">
      <label htmlFor={id}>{label}</label>
      <input id={id} type="number" inputMode="numeric" min={min} max={max} value={value} onChange={(event) => onChange(id, event.target.value)} required />
    </span>
  );
}

function TextField({ label, id, value, onChange }: {
  label: string;
  id: string;
  value: string;
  onChange: (key: string, value: string) => void;
}) {
  return (
    <span className="field">
      <label htmlFor={id}>{label}</label>
      <input id={id} value={value} onChange={(event) => onChange(id, event.target.value)} />
    </span>
  );
}
