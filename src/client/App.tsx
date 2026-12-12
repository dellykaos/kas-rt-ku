import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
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
import AccountSecuritySettings from './AccountSecuritySettings';

type AuthState = 'loading' | 'setup' | 'login' | 'authenticated';
type PageKey = 'ringkasan' | 'rumah' | 'pembayaran' | 'kas' | 'laporan' | 'tunggakan' | 'pengaturan' | 'impor';
type IconKey = PageKey | 'more';

const pageLabels: Record<PageKey, string> = {
  ringkasan: 'Ringkasan',
  rumah: 'Rumah',
  pembayaran: 'Pembayaran',
  kas: 'Kas',
  laporan: 'Laporan',
  tunggakan: 'Tunggakan',
  pengaturan: 'Pengaturan',
  impor: 'Impor'
};

const menuPages: PageKey[] = ['ringkasan', 'rumah', 'pembayaran', 'kas', 'laporan', 'tunggakan'];
const dataPages: PageKey[] = ['pengaturan', 'impor'];
const mobilePages: PageKey[] = ['ringkasan', 'pembayaran', 'tunggakan'];
const morePages: PageKey[] = ['rumah', 'kas', 'laporan', 'pengaturan', 'impor'];

function NavIcon({ icon }: { icon: IconKey }) {
  const paths: Record<IconKey, ReactNode> = {
    ringkasan: <><rect x="3" y="3" width="7" height="7" rx="2" /><rect x="14" y="3" width="7" height="7" rx="2" /><rect x="3" y="14" width="7" height="7" rx="2" /><rect x="14" y="14" width="7" height="7" rx="2" /></>,
    rumah: <><path d="M3 11l9-7 9 7" /><path d="M5 10v10h14V10" /><path d="M10 20v-5h4v5" /></>,
    pembayaran: <><rect x="3" y="6" width="18" height="13" rx="3" /><path d="M3 10h18" /><path d="M7 15h4" /></>,
    kas: <><path d="M4 7h13a3 3 0 0 1 3 3v7a3 3 0 0 1-3 3H6a2 2 0 0 1-2-2V7z" /><path d="M4 7l11-3v3" /><circle cx="16" cy="13.5" r="1.3" /></>,
    laporan: <><path d="M7 3h7l5 5v13H7z" /><path d="M14 3v5h5" /><path d="M10 13h6M10 17h6" /></>,
    tunggakan: <><path d="M6 16v-5a6 6 0 1 1 12 0v5l1.5 2h-15z" /><path d="M10 20a2 2 0 0 0 4 0" /></>,
    pengaturan: <><circle cx="12" cy="12" r="3" /><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M5.6 18.4L7 17M17 7l1.4-1.4" /></>,
    impor: <><path d="M12 3v12" /><path d="M7 10l5 5 5-5" /><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" /></>,
    more: <><circle cx="5" cy="12" r="1.4" /><circle cx="12" cy="12" r="1.4" /><circle cx="19" cy="12" r="1.4" /></>
  };
  return (
    <svg className="nav-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      {paths[icon]}
    </svg>
  );
}

function Brand() {
  return (
    <div className="brand">
      <span className="brand-mark" aria-hidden="true">RT</span>
      <div>
        <strong>Kas RT-ku</strong>
        <span>Buku iuran bendahara</span>
      </div>
    </div>
  );
}

export default function App() {
  const [authState, setAuthState] = useState<AuthState>('loading');
  const [demoMode, setDemoMode] = useState(false);
  const [page, setPage] = useState<PageKey>('ringkasan');
  const [cashInitialMonth, setCashInitialMonth] = useState<string | undefined>(undefined);
  const [reportInitialMonth, setReportInitialMonth] = useState<string | undefined>(undefined);
  const [householdFocusId, setHouseholdFocusId] = useState<number | undefined>(undefined);
  const [moreSheetOpen, setMoreSheetOpen] = useState(false);
  const moreButtonRef = useRef<HTMLButtonElement | null>(null);
  const sheetRef = useRef<HTMLDivElement | null>(null);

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

  useEffect(() => {
    if (!moreSheetOpen) {
      return undefined;
    }
    sheetRef.current?.querySelector<HTMLButtonElement>('button')?.focus();
    function handleSheetKeys(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        setMoreSheetOpen(false);
        moreButtonRef.current?.focus();
        return;
      }
      if (event.key !== 'Tab') {
        return;
      }
      const focusable = Array.from(sheetRef.current?.querySelectorAll<HTMLButtonElement>('button') ?? []);
      if (focusable.length === 0) {
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      if (event.shiftKey && (active === first || !sheetRef.current?.contains(active))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || !sheetRef.current?.contains(active))) {
        event.preventDefault();
        first.focus();
      }
    }
    document.addEventListener('keydown', handleSheetKeys);
    return () => document.removeEventListener('keydown', handleSheetKeys);
  }, [moreSheetOpen]);

  if (authState === 'loading') {
    return <main className="auth-shell"><p className="loading">Memuat Kas RT-ku…</p></main>;
  }

  if (authState === 'setup' || authState === 'login') {
    return <AuthScreen mode={authState} demoMode={demoMode} onAuthenticated={() => setAuthState('authenticated')} />;
  }

  const shellClass = `${page === 'ringkasan' ? 'app-shell summary-shell' : 'app-shell'}${demoMode ? ' has-demo-banner' : ''}`;
  const logout = () => {
    void api('/api/auth/logout', { method: 'POST' }).finally(() => setAuthState('login'));
  };
  const openPage = (target: PageKey) => {
    setPage(target);
    setMoreSheetOpen(false);
  };
  const moreActive = morePages.includes(page);

  return (
    <div className={shellClass}>
      <aside className="side-nav glass-surface" aria-label="Navigasi utama">
        <Brand />
        <p className="nav-label">Menu</p>
        <nav className="side-nav-group">
          {menuPages.map((item) => (
            <button
              key={item}
              type="button"
              className={page === item ? 'active' : ''}
              aria-current={page === item ? 'page' : undefined}
              onClick={() => openPage(item)}
            >
              <NavIcon icon={item} />
              {pageLabels[item]}
            </button>
          ))}
        </nav>
        <p className="nav-label">Data</p>
        <nav className="side-nav-group" aria-label="Data">
          {dataPages.map((item) => (
            <button
              key={item}
              type="button"
              className={page === item ? 'active' : ''}
              aria-current={page === item ? 'page' : undefined}
              onClick={() => openPage(item)}
            >
              <NavIcon icon={item} />
              {pageLabels[item]}
            </button>
          ))}
        </nav>
        <div className="side-nav-footer">
          <button className="quiet-button" type="button" onClick={logout}>Keluar</button>
        </div>
      </aside>

      <div className="app-main-column">
        <header className="topbar glass-surface">
          <Brand />
          <button className="quiet-button" type="button" onClick={logout}>Keluar</button>
        </header>

        {demoMode && <DemoBanner />}

        <main className="page-canvas">
          {page === 'ringkasan' && (
            <SummaryPage
              onOpenHouseholds={() => openPage('rumah')}
              onOpenHousehold={(householdId) => {
                setHouseholdFocusId(householdId);
                openPage('rumah');
              }}
              onOpenPayments={() => openPage('pembayaran')}
              onOpenArrears={() => openPage('tunggakan')}
              onOpenCash={(month) => {
                setCashInitialMonth(month);
                openPage('kas');
              }}
              onOpenReport={(month) => {
                setReportInitialMonth(month);
                openPage('laporan');
              }}
              onOpenSettings={() => openPage('pengaturan')}
            />
          )}
          {page === 'rumah' && <HouseholdsPage key={householdFocusId ?? 'all'} focusHouseholdId={householdFocusId} />}
          {page === 'pembayaran' && <PaymentsPage />}
          {page === 'kas' && <CashPage key={cashInitialMonth ?? 'current'} initialMonth={cashInitialMonth} onOpenSettings={() => openPage('pengaturan')} />}
          {page === 'laporan' && <ReportGatePage key={reportInitialMonth ?? 'current'} initialMonth={reportInitialMonth} onOpenSettings={() => openPage('pengaturan')} />}
          {page === 'impor' && <BankImportPage />}
          {page === 'tunggakan' && <ArrearsPage />}
          {page === 'pengaturan' && <SettingsPage demoMode={demoMode} onSessionExpired={() => setAuthState('login')} />}
        </main>
      </div>

      <nav className="bottom-nav glass-surface" aria-label="Navigasi utama">
        {mobilePages.map((item) => (
          <button
            key={item}
            type="button"
            className={page === item ? 'active' : ''}
            aria-current={page === item ? 'page' : undefined}
            onClick={() => openPage(item)}
          >
            <NavIcon icon={item} />
            <span>{pageLabels[item]}</span>
          </button>
        ))}
        <button
          ref={moreButtonRef}
          type="button"
          className={moreActive ? 'active' : ''}
          aria-current={moreActive ? 'page' : undefined}
          aria-expanded={moreSheetOpen}
          aria-controls="more-navigation-sheet"
          onClick={() => setMoreSheetOpen(true)}
        >
          <NavIcon icon="more" />
          <span>Lainnya</span>
        </button>
      </nav>

      {moreSheetOpen && (
        <div className="sheet-scrim" onClick={() => setMoreSheetOpen(false)}>
          <div
            ref={sheetRef}
            id="more-navigation-sheet"
            className="more-sheet glass-surface"
            role="dialog"
            aria-modal="true"
            aria-label="Menu lainnya"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="more-sheet-header">
              <h2>Menu lainnya</h2>
              <button type="button" className="quiet-button" onClick={() => setMoreSheetOpen(false)}>Tutup</button>
            </div>
            <div className="more-sheet-grid">
              {morePages.map((item) => (
                <button
                  key={item}
                  type="button"
                  className={page === item ? 'active' : ''}
                  aria-current={page === item ? 'page' : undefined}
                  onClick={() => openPage(item)}
                >
                  <NavIcon icon={item} />
                  {pageLabels[item]}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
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

function SettingsPage({ demoMode, onSessionExpired }: { demoMode: boolean; onSessionExpired: () => void }) {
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

      <AccountSecuritySettings demoMode={demoMode} onSessionExpired={onSessionExpired} />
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
