import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { api, ApiError, type Settings } from './api';
import { settingsPayloadFromForm, settingsToForm } from './settings-form';
import { formatRupiah } from '../shared/domain.js';
import HouseholdsPage from './HouseholdsPage';
import PaymentsPage from './PaymentsPage';
import ArrearsPage from './ArrearsPage';
import BankImportPage from './BankImportPage';
import SummaryPage from './SummaryPage';
import CashPage from './CashPage';
import ReportGatePage from './ReportGatePage';
import CashOpeningSettings from './CashOpeningSettings';

type AuthState = 'loading' | 'setup' | 'login' | 'authenticated';
type PageKey = 'ringkasan' | 'rumah' | 'pembayaran' | 'kas' | 'laporan' | 'tunggakan' | 'pengaturan' | 'impor';

const pages: Array<{ key: PageKey; label: ReactNode }> = [
  { key: 'ringkasan', label: <>Ring<wbr />kasan</> },
  { key: 'rumah', label: 'Rumah' },
  { key: 'pembayaran', label: <>Pem<wbr />ba<wbr />yaran</> },
  { key: 'kas', label: 'Kas' },
  { key: 'laporan', label: <>Lapo<wbr />ran</> },
  { key: 'tunggakan', label: <>Tung<wbr />gakan</> },
  { key: 'pengaturan', label: <>Peng<wbr />at<wbr />uran</> },
  { key: 'impor', label: 'Impor' }
];

export default function App() {
  const [authState, setAuthState] = useState<AuthState>('loading');
  const [demoMode, setDemoMode] = useState(false);
  const [page, setPage] = useState<PageKey>('ringkasan');
  const [cashInitialMonth, setCashInitialMonth] = useState<string | undefined>(undefined);
  const [reportInitialMonth, setReportInitialMonth] = useState<string | undefined>(undefined);
  const [householdFocusId, setHouseholdFocusId] = useState<number | undefined>(undefined);

  useEffect(() => {
    async function restoreAuth() {
      try {
        const setup = await api<{ needsSetup: boolean; demoMode: boolean }>('/api/auth/setup');
        setDemoMode(setup.demoMode);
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
    return <AuthScreen mode={authState} demoMode={demoMode} onAuthenticated={() => setAuthState('authenticated')} />;
  }

  const shellClass = `${page === 'ringkasan' ? 'app-shell summary-shell' : 'app-shell'}${demoMode ? ' has-demo-banner' : ''}`;

  return (
    <div className={shellClass}>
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

      {demoMode && <DemoBanner />}

      <main className="page-canvas">
        {page === 'ringkasan' && (
          <SummaryPage
            onOpenHouseholds={() => setPage('rumah')}
            onOpenHousehold={(householdId) => {
              setHouseholdFocusId(householdId);
              setPage('rumah');
            }}
            onOpenPayments={() => setPage('pembayaran')}
            onOpenArrears={() => setPage('tunggakan')}
            onOpenCash={(month) => {
              setCashInitialMonth(month);
              setPage('kas');
            }}
            onOpenReport={(month) => {
              setReportInitialMonth(month);
              setPage('laporan');
            }}
            onOpenSettings={() => setPage('pengaturan')}
          />
        )}
        {page === 'rumah' && <HouseholdsPage key={householdFocusId ?? 'all'} focusHouseholdId={householdFocusId} />}
        {page === 'pembayaran' && <PaymentsPage />}
        {page === 'kas' && <CashPage key={cashInitialMonth ?? 'current'} initialMonth={cashInitialMonth} onOpenSettings={() => setPage('pengaturan')} />}
        {page === 'laporan' && <ReportGatePage key={reportInitialMonth ?? 'current'} initialMonth={reportInitialMonth} onOpenSettings={() => setPage('pengaturan')} />}
        {page === 'impor' && <BankImportPage />}
        {page === 'tunggakan' && <ArrearsPage />}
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

function DemoBanner() {
  return <p className="demo-banner">Mode demo: seluruh data fiktif. Passphrase demo ada di README.</p>;
}

function AuthScreen({ mode, demoMode, onAuthenticated }: { mode: 'setup' | 'login'; demoMode: boolean; onAuthenticated: () => void }) {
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
      {demoMode && <DemoBanner />}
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
      const parsed = settingsPayloadFromForm(form);
      if (!parsed.ok) {
        setError(parsed.error);
        setPending(false);
        return;
      }
      const saved = await api<Settings>('/api/settings', {
        method: 'PUT',
        body: JSON.stringify(parsed.payload)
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

      <CashOpeningSettings settings={settings} />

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
            inputMode="decimal"
            value={form.monthly_fee_rupiah}
            onChange={(event) => update('monthly_fee_rupiah', event.target.value)}
            aria-describedby="monthly_fee_rupiah-help"
            required
          />
          <p className="field-help" id="monthly_fee_rupiah-help">Gunakan format 200.000 atau 200.000,50. Nilai saat ini: {formatRupiah(settings.monthly_fee_sen)}</p>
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
            aria-describedby="wa_reminder_template-help-placeholders wa_reminder_template-help-batas wa_reminder_template-help-jatuh-tempo"
          />
          <p className="field-help" id="wa_reminder_template-help-placeholders">
            Placeholder tersedia: <code>{'{nama}'}</code>, <code>{'{kavling}'}</code>, <code>{'{rincian}'}</code>, <code>{'{total}'}</code>, <code>{'{nominal_transfer}'}</code>, <code>{'{rekening}'}</code>, <code>{'{atas_nama}'}</code>, <code>{'{jatuh_tempo}'}</code>, dan <code>{'{batas_transfer}'}</code>. Placeholder lain dibiarkan apa adanya.
          </p>
          <p className="field-help" id="wa_reminder_template-help-batas">
            <code>{'{batas_transfer}'}</code> diisi “paling lambat [tanggal jatuh tempo]” hingga hari jatuh tempo, dan “untuk melunasi tunggakan” setelahnya. Gunakan tanpa kata “sebelum” di depannya.
          </p>
          <p className="field-help" id="wa_reminder_template-help-jatuh-tempo">
            <code>{'{jatuh_tempo}'}</code> selalu berisi tanggal jatuh tempo siklus, termasuk jika tanggalnya sudah lewat.
          </p>
        </fieldset>

        {error && <p className="form-error" role="alert">{error}</p>}
        {message && <p className="form-success" role="status">{message}</p>}
        <button className="primary-button" type="submit" disabled={pending}>{pending ? 'Menyimpan…' : 'Simpan pengaturan'}</button>
      </form>
    </section>
  );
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
