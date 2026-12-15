import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { api, ApiError, deleteReportLogo, fetchReportLogo, uploadReportLogo, type SessionUser, type Settings, type UserRole } from './api';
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
type PageKey = 'ringkasan' | 'rumah' | 'pembayaran' | 'kas' | 'laporan' | 'tunggakan' | 'pengaturan' | 'impor' | 'akun';
type IconKey = PageKey | 'more';

const pageLabels: Record<PageKey, string> = {
  ringkasan: 'Ringkasan',
  rumah: 'Rumah',
  pembayaran: 'Pembayaran',
  kas: 'Kas',
  laporan: 'Laporan',
  tunggakan: 'Tunggakan',
  pengaturan: 'Pengaturan',
  impor: 'Impor',
  akun: 'Akun saya'
};

function pagesForRole(role: UserRole): { menu: PageKey[]; data: PageKey[]; all: PageKey[] } {
  if (role === 'viewer') {
    const menu: PageKey[] = ['ringkasan', 'laporan'];
    const data: PageKey[] = ['akun'];
    return { menu, data, all: [...menu, ...data] };
  }
  if (role === 'rt') {
    const menu: PageKey[] = ['ringkasan', 'rumah', 'pembayaran', 'kas', 'laporan', 'tunggakan'];
    const data: PageKey[] = ['pengaturan', 'akun'];
    return { menu, data, all: [...menu, ...data] };
  }
  const menu: PageKey[] = ['ringkasan', 'rumah', 'pembayaran', 'kas', 'laporan', 'tunggakan'];
  const data: PageKey[] = ['pengaturan', 'impor', 'akun'];
  return { menu, data, all: [...menu, ...data] };
}

function NavIcon({ icon }: { icon: IconKey }) {
  const paths: Record<IconKey, ReactNode> = {
    ringkasan: <><rect x="3" y="3" width="7" height="7" rx="2" /><rect x="14" y="3" width="7" height="7" rx="2" /><rect x="3" y="14" width="7" height="7" rx="2" /><rect x="14" y="14" width="7" height="7" rx="2" /></>,
    rumah: <><path d="M3 11l9-7 9 7" /><path d="M5 10v10h14V10" /><path d="M10 20v-5h4v5" /></>,
    pembayaran: <><rect x="3" y="6" width="18" height="13" rx="3" /><path d="M3 10h18" /><path d="M7 15h4" /></>,
    kas: <><path d="M4 7h13a3 3 0 0 1 3 3v7a3 3 0 0 1-3 3H6a2 2 0 0 1-2-2V7z" /><path d="M4 7l11-3v3" /><circle cx="16" cy="13.5" r="1.3" /></>,
    laporan: <><path d="M7 3h7l5 5v13H7z" /><path d="M14 3v5h5" /><path d="M10 13h6M10 17h6" /></>,
    tunggakan: <><path d="M6 16v-5a6 6 0 1 1 12 0v5l1.5 2h-15z" /><path d="M10 20a2 2 0 0 0 4 0" /></>,
    pengaturan: <><circle cx="12" cy="12" r="3" /><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M5.6 18.4L7 17M17 7l1.4-1.4" /></>,
    akun: <><circle cx="12" cy="8" r="3.5" /><path d="M5 20a7 7 0 0 1 14 0" /></>,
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
  const [sessionUser, setSessionUser] = useState<SessionUser | null>(null);
  const [page, setPage] = useState<PageKey>('ringkasan');
  const [cashInitialMonth, setCashInitialMonth] = useState<string | undefined>(undefined);
  const [reportInitialMonth, setReportInitialMonth] = useState<string | undefined>(undefined);
  const [householdFocusId, setHouseholdFocusId] = useState<number | undefined>(undefined);
  const [moreSheetOpen, setMoreSheetOpen] = useState(false);
  const moreButtonRef = useRef<HTMLButtonElement | null>(null);
  const sheetRef = useRef<HTMLDivElement | null>(null);

  function closeMoreSheet() {
    setMoreSheetOpen(false);
    moreButtonRef.current?.focus();
  }

  useEffect(() => {
    async function restoreAuth() {
      try {
        const setup = await api<{ needsSetup: boolean; demoMode: boolean }>('/api/auth/setup');
        setDemoMode(setup.demoMode);
        if (setup.needsSetup) {
          setAuthState('setup');
          return;
        }
        const session = await api<{ user: SessionUser }>('/api/auth/session');
        setSessionUser(session.user);
        setAuthState('authenticated');
      } catch {
        setAuthState('login');
      }
    }
    void restoreAuth();
  }, []);

  useEffect(() => {
    function handleUnauthorized() {
      setSessionUser(null);
      setAuthState('login');
    }
    window.addEventListener('kasrt:unauthorized', handleUnauthorized);
    return () => window.removeEventListener('kasrt:unauthorized', handleUnauthorized);
  }, []);

  useEffect(() => {
    if (!moreSheetOpen) {
      return undefined;
    }
    sheetRef.current?.querySelector<HTMLButtonElement>('button')?.focus();
    function handleSheetKeys(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeMoreSheet();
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
    return <AuthScreen mode={authState} demoMode={demoMode} onAuthenticated={(user) => { setSessionUser(user); setAuthState('authenticated'); }} />;
  }

  if (!sessionUser) {
    return <main className="auth-shell"><p className="loading">Memuat sesi…</p></main>;
  }

  const shellClass = `${page === 'ringkasan' ? 'app-shell summary-shell' : 'app-shell'}${demoMode ? ' has-demo-banner' : ''}`;
  const logout = () => {
    void api('/api/auth/logout', { method: 'POST' }).finally(() => {
      setSessionUser(null);
      setAuthState('login');
    });
  };
  const openPage = (target: PageKey) => {
    setPage(target);
    setMoreSheetOpen(false);
  };
  const role = sessionUser.role;
  const visible = pagesForRole(role);
  const menuPages = visible.menu;
  const dataPages = visible.data;
  const preferredMobile: PageKey[] = role === 'viewer' ? ['ringkasan', 'laporan', 'akun'] : ['ringkasan', 'pembayaran', 'tunggakan'];
  const mobilePages: PageKey[] = preferredMobile.filter((item) => visible.all.includes(item));
  for (const item of visible.all) {
    if (mobilePages.length >= 3) break;
    if (!mobilePages.includes(item) && item !== 'pengaturan' && item !== 'impor') mobilePages.push(item);
  }
  const morePages: PageKey[] = visible.all.filter((item) => !mobilePages.includes(item))
    .sort((left, right) => (left === 'akun' ? -1 : 0) - (right === 'akun' ? -1 : 0));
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
          <div className="topbar-actions">
            <span className="user-chip">{sessionUser.displayName} · {role}</span>
            <button className="quiet-button" type="button" onClick={logout}>Keluar</button>
          </div>
        </header>

        {demoMode && <DemoBanner />}

        <main className="page-canvas">
          {page === 'ringkasan' && (
            <SummaryPage
              role={role}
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
          {page === 'rumah' && visible.all.includes('rumah') && <HouseholdsPage key={householdFocusId ?? 'all'} focusHouseholdId={householdFocusId} readOnly={role === 'rt'} />}
          {page === 'pembayaran' && visible.all.includes('pembayaran') && <PaymentsPage readOnly={role === 'rt'} />}
          {page === 'kas' && visible.all.includes('kas') && <CashPage key={cashInitialMonth ?? 'current'} initialMonth={cashInitialMonth} readOnly={role === 'rt'} onOpenSettings={() => openPage('pengaturan')} />}
          {page === 'laporan' && visible.all.includes('laporan') && <ReportGatePage key={reportInitialMonth ?? 'current'} initialMonth={reportInitialMonth} role={role} onOpenSettings={() => openPage('pengaturan')} />}
          {page === 'impor' && visible.all.includes('impor') && <BankImportPage />}
          {page === 'tunggakan' && visible.all.includes('tunggakan') && <ArrearsPage readOnly={role === 'rt'} />}
          {page === 'pengaturan' && visible.all.includes('pengaturan') && <SettingsPage role={role} demoMode={demoMode} onSessionExpired={() => setAuthState('login')} />}
          {page === 'akun' && <AccountSecuritySettings standalone demoMode={demoMode} onSessionExpired={() => setAuthState('login')} />}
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
        <div className="sheet-scrim" onClick={closeMoreSheet}>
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
              <button type="button" className="quiet-button" onClick={closeMoreSheet}>Tutup</button>
            </div>
            <div className="more-sheet-grid">
              {morePages.map((item) => (
                <button
                  key={item}
                  type="button"
                  className={page === item ? 'active' : ''}
                  aria-current={page === item ? 'page' : undefined}
                  onClick={() => {
                    setPage(item);
                    closeMoreSheet();
                  }}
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
  return <p className="demo-banner">Mode demo: seluruh data fiktif. Akun demo ada di README.</p>;
}

function AuthScreen({ mode, demoMode, onAuthenticated }: { mode: 'setup' | 'login'; demoMode: boolean; onAuthenticated: (user: SessionUser) => void }) {
  const [username, setUsername] = useState('');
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
        body: JSON.stringify(isSetup ? { passphrase } : { username, passphrase })
      });
      const session = await api<{ user: SessionUser }>('/api/auth/session');
      onAuthenticated(session.user);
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
        <h1 id="auth-title">{isSetup ? 'Buat passphrase bendahara' : 'Masuk ke Kas RT-ku'}</h1>
        <p className="auth-copy">
          {isSetup
            ? 'Satu passphrase dipakai untuk menjaga data iuran di perangkat ini. Minimal 8 karakter.'
            : 'Masukkan username dan passphrase akun Anda untuk membuka buku kas.'}
        </p>
        <form onSubmit={submit}>
          {!isSetup && (
            <>
              <label htmlFor="username">Username</label>
              <input
                id="username"
                value={username}
                autoComplete="username"
                autoCapitalize="none"
                onChange={(event) => setUsername(event.target.value)}
                required
              />
            </>
          )}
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

function SettingsPage({ role, demoMode, onSessionExpired: _onSessionExpired }: { role: UserRole; demoMode: boolean; onSessionExpired: () => void }) {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [form, setForm] = useState<Record<string, string>>({});
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const [logoPreviews, setLogoPreviews] = useState<Record<'left' | 'right', string | null>>({ left: null, right: null });
  const [logoFiles, setLogoFiles] = useState<Record<'left' | 'right', File | null>>({ left: null, right: null });
  const [logoRemoved, setLogoRemoved] = useState<Record<'left' | 'right', boolean>>({ left: false, right: false });
  const [logoErrors, setLogoErrors] = useState<Record<'left' | 'right', string>>({ left: '', right: '' });

  useEffect(() => {
    let cancelled = false;
    const objectUrls: string[] = [];
    void Promise.all((['left', 'right'] as const).map(async (side) => {
      try {
        const url = await fetchReportLogo(side);
        if (url) {
          objectUrls.push(url);
        }
        if (!cancelled) {
          setLogoPreviews((current) => ({ ...current, [side]: url }));
        }
      } catch {
        if (!cancelled) {
          setLogoErrors((current) => ({ ...current, [side]: 'Logo tidak dapat dimuat.' }));
        }
      }
    }));
    return () => {
      cancelled = true;
      objectUrls.forEach((url) => URL.revokeObjectURL(url));
    };
  }, []);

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
      const failedLogos: string[] = [];
      for (const side of ['left', 'right'] as const) {
        try {
          if (logoFiles[side]) {
            await uploadReportLogo(side, logoFiles[side]!);
          } else if (logoRemoved[side]) {
            await deleteReportLogo(side);
          }
        } catch (caught) {
          failedLogos.push(caught instanceof ApiError ? caught.message : `Logo ${side === 'left' ? 'kiri' : 'kanan'} gagal disimpan.`);
        }
      }
      setLogoFiles({ left: null, right: null });
      setLogoRemoved({ left: false, right: false });
      setLogoErrors({ left: '', right: '' });
      if (failedLogos.length > 0) {
        setError(`Pengaturan tersimpan, tetapi ${failedLogos.join(' ')}`);
      } else {
        setMessage('Pengaturan tersimpan.');
      }
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Pengaturan gagal disimpan.');
    } finally {
      setPending(false);
    }
  }

  function update(key: string, value: string) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  function validateLogo(file: File): string {
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      return 'Format file tidak didukung. Pakai PNG, JPG, atau WebP.';
    }
    if (file.size > 1024 * 1024) {
      const megaBytes = (file.size / (1024 * 1024)).toLocaleString('id-ID', { maximumFractionDigits: 1 });
      return `File ${megaBytes} MB terlalu besar. Pilih gambar maksimal 1 MB.`;
    }
    return '';
  }

  function chooseLogo(side: 'left' | 'right', file: File | null) {
    if (!file) {
      return;
    }
    const validationError = validateLogo(file);
    if (validationError) {
      setLogoErrors((current) => ({ ...current, [side]: validationError }));
      return;
    }
    const previewUrl = URL.createObjectURL(file);
    setLogoFiles((current) => ({ ...current, [side]: file }));
    setLogoRemoved((current) => ({ ...current, [side]: false }));
    setLogoPreviews((current) => {
      if (current[side]?.startsWith('blob:')) {
        URL.revokeObjectURL(current[side]!);
      }
      return { ...current, [side]: previewUrl };
    });
    setLogoErrors((current) => ({ ...current, [side]: '' }));
  }

  function removeLogo(side: 'left' | 'right') {
    if (logoPreviews[side]?.startsWith('blob:')) {
      URL.revokeObjectURL(logoPreviews[side]!);
    }
    setLogoFiles((current) => ({ ...current, [side]: null }));
    setLogoRemoved((current) => ({ ...current, [side]: true }));
    setLogoPreviews((current) => ({ ...current, [side]: null }));
    setLogoErrors((current) => ({ ...current, [side]: '' }));
  }

  if (!settings) {
    return <section className="page-section"><p className="loading">Memuat pengaturan…</p>{error && <p className="form-error">{error}</p>}</section>;
  }

  if (role === 'rt') {
    return (
      <section className="page-section settings-page" aria-labelledby="settings-title">
        <header className="page-heading">
          <p className="eyebrow">Pengaturan</p>
          <h1 id="settings-title">Aturan buku kas RT</h1>
          <p>Mode baca saja untuk role RT. Perubahan pengaturan hanya dapat dilakukan Bendahara.</p>
        </header>
        <div className="panel">
          <dl className="settings-readonly-list">
            <div><dt>Iuran bulanan</dt><dd>{formatRupiah(settings.monthly_fee_sen)}</dd></div>
            <div><dt>Tanggal buka iuran</dt><dd>{settings.billing_open_day}</dd></div>
            <div><dt>Tanggal jatuh tempo</dt><dd>{settings.due_day}</dd></div>
            <div><dt>Tanggal tutup buku</dt><dd>{settings.book_cutoff_day}</dd></div>
            <div><dt>Rekening BCA</dt><dd>{settings.bca_account_no || 'Belum diisi'} a.n. {settings.bca_account_name || '-'}</dd></div>
            <div><dt>Bendahara</dt><dd>{settings.treasurer_name || '-'}</dd></div>
            <div><dt>Wakil bendahara</dt><dd>{settings.deputy_name || '-'}</dd></div>
            <div><dt>Ketua RT</dt><dd>{settings.ketua_rt_name || '-'}</dd></div>
            <div><dt>Kop laporan</dt><dd>{settings.report_kop_line_1 ? [settings.report_kop_line_1, settings.report_kop_line_2, settings.report_kop_line_3, settings.report_kop_line_4].filter(Boolean).join(' · ') : 'Belum diisi'}</dd></div>
          </dl>
        </div>
      </section>
    );
  }

  return (
    <section className="page-section settings-page" aria-labelledby="settings-title">
      <header className="page-heading">
        <p className="eyebrow">Pengaturan</p>
        <h1 id="settings-title">Aturan buku kas RT</h1>
        <p>
          Iuran bulanan saat ini <strong>{formatRupiah(settings.monthly_fee_sen)}</strong>.
        </p>
      </header>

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
            <TextField label="Nama ketua RT" id="ketua_rt_name" value={form.ketua_rt_name} onChange={update} maxLength={80} />
          </div>
          <p className="field-help">Nama ketua RT tampil di blok “Menyetujui, Ketua RT” pada laporan. Kosongkan untuk garis tanda tangan manual.</p>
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

        <fieldset aria-describedby="kop-help">
          <legend>Kop laporan</legend>
          <p className="field-help" id="kop-help">Muncul di bagian atas laporan kas dan PDF. Kop tampil bila baris 1 terisi.</p>
          <div className="field-grid two">
            <TextField label="Baris 1" id="report_kop_line_1" value={form.report_kop_line_1} onChange={update} maxLength={60} />
            <TextField label="Baris 2" id="report_kop_line_2" value={form.report_kop_line_2} onChange={update} maxLength={60} />
            <TextField label="Baris 3" id="report_kop_line_3" value={form.report_kop_line_3} onChange={update} maxLength={60} />
            <TextField label="Baris 4" id="report_kop_line_4" value={form.report_kop_line_4} onChange={update} maxLength={60} />
          </div>
          <TextField label="Nama di judul laporan" id="report_title_name" value={form.report_title_name} onChange={update} maxLength={60} />
          <p className="field-help">Menjadi “LAPORAN KAS WARGA {form.report_title_name?.trim() ? form.report_title_name.trim().toUpperCase() : '…'}”. Kosong = “LAPORAN KAS BULANAN”.</p>
          <div className="logo-settings-grid">
            {(['left', 'right'] as const).map((side) => (
              <LogoPicker
                key={side}
                side={side}
                previewUrl={logoPreviews[side]}
                error={logoErrors[side]}
                onChoose={(file) => chooseLogo(side, file)}
                onRemove={() => removeLogo(side)}
              />
            ))}
          </div>
          <div className="kop-preview" aria-live="polite">
            <p className="preview-label">Pratinjau di laporan</p>
            {form.report_kop_line_1?.trim() ? (
              <div className="kop-preview-box">
                <span className="kop-preview-logo">{logoPreviews.left ? <img src={logoPreviews.left} alt="" /> : null}</span>
                <span className="kop-preview-lines">
                  {[form.report_kop_line_1, form.report_kop_line_2, form.report_kop_line_3, form.report_kop_line_4].filter((line) => line?.trim()).map((line) => <strong key={line}>{line}</strong>)}
                </span>
                <span className="kop-preview-logo">{logoPreviews.right ? <img src={logoPreviews.right} alt="" /> : null}</span>
              </div>
            ) : <p className="field-help">Kop belum diisi. Laporan dicetak tanpa kop, dimulai dari judul.</p>}
          </div>
        </fieldset>

        {error && <p className="form-error" role="alert">{error}</p>}
        {message && <p className="form-success" role="status">{message}</p>}
        <button className="primary-button" type="submit" disabled={pending}>{pending ? 'Menyimpan…' : 'Simpan pengaturan'}</button>
      </form>

      {role === 'bendahara' && <AccountSecuritySettings demoMode={demoMode} onSessionExpired={_onSessionExpired} />}
      {role === 'bendahara' && <UserManagementSettings demoMode={demoMode} />}
    </section>
  );
}


function LogoPicker({ side, previewUrl, error, onChoose, onRemove }: {
  side: 'left' | 'right';
  previewUrl: string | null;
  error: string;
  onChoose: (file: File | null) => void;
  onRemove: () => void;
}) {
  const sideLabel = side === 'left' ? 'kiri' : 'kanan';
  const helpId = `logo-${side}-help`;
  return (
    <div className="logo-slot">
      <div className="logo-thumb">{previewUrl ? <img src={previewUrl} alt={`Logo ${sideLabel}`} /> : 'Belum ada logo'}</div>
      <div>
        <strong>Logo {sideLabel}</strong>
        {error ? <p className="form-error" role="alert">{error}</p> : <p className="field-help" id={helpId}>PNG, JPG, atau WebP, maks. 1 MB. Opsional.</p>}
        <div className="logo-actions">
          <label className="quiet-button logo-file-button">
            {previewUrl ? 'Ganti logo' : 'Pilih logo'}
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              aria-label={`${previewUrl ? 'Ganti' : 'Pilih'} logo ${sideLabel}`}
              aria-describedby={helpId}
              onChange={(event) => {
                onChoose(event.target.files?.[0] ?? null);
                event.target.value = '';
              }}
            />
          </label>
          {previewUrl && <button className="quiet-button" type="button" onClick={onRemove}>Hapus</button>}
        </div>
      </div>
    </div>
  );
}

function UserManagementSettings({ demoMode }: { demoMode: boolean }) {
  const [rows, setRows] = useState<SessionUser[]>([]);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [createForm, setCreateForm] = useState({ username: '', displayName: '', role: 'viewer' as UserRole, passphrase: '' });
  const [resetPassphrases, setResetPassphrases] = useState<Record<number, string>>({});
  const [pending, setPending] = useState(false);

  function userHeaders(headers: Record<string, string> = {}) {
    return { ...headers, 'x-kasrt-request': 'users' };
  }

  async function loadUsers() {
    try {
      setRows(await api<SessionUser[]>('/api/users'));
      setError('');
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Daftar akun tidak dapat dimuat.');
    }
  }

  useEffect(() => {
    void loadUsers();
  }, []);

  async function createUser(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError('');
    setMessage('');
    try {
      await api('/api/users', {
        method: 'POST',
        headers: userHeaders(),
        body: JSON.stringify(createForm)
      });
      setCreateForm({ username: '', displayName: '', role: 'viewer', passphrase: '' });
      setMessage('Akun baru tersimpan.');
      await loadUsers();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Akun tidak dapat disimpan.');
    } finally {
      setPending(false);
    }
  }

  async function saveUser(row: SessionUser, patch: { role?: UserRole; isActive?: boolean }) {
    setError('');
    setMessage('');
    try {
      await api(`/api/users/${row.id}`, {
        method: 'PATCH',
        headers: userHeaders(),
        body: JSON.stringify(patch)
      });
      setMessage('Perubahan akun tersimpan; sesi akun tersebut dicabut.');
      await loadUsers();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Perubahan akun gagal disimpan.');
    }
  }

  async function resetPassphrase(row: SessionUser) {
    const newPassphrase = resetPassphrases[row.id] ?? '';
    if (newPassphrase.length < 8) {
      setError('Passphrase reset minimal 8 karakter.');
      return;
    }
    setError('');
    setMessage('');
    try {
      await api(`/api/users/${row.id}/reset-passphrase`, {
        method: 'POST',
        headers: userHeaders(),
        body: JSON.stringify({ newPassphrase })
      });
      setResetPassphrases((current) => ({ ...current, [row.id]: '' }));
      setMessage(`Passphrase ${row.username} berhasil direset; sesi akun tersebut dicabut.`);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Reset passphrase gagal.');
    }
  }

  return (
    <section className="settings-users" aria-labelledby="users-title">
      <h2 id="users-title">Kelola akun</h2>
      {demoMode && <p className="field-help">Mode demo: perubahan akun ditolak server.</p>}
      <form className="settings-form user-create-form" onSubmit={createUser}>
        <fieldset>
          <legend>Akun baru</legend>
          <div className="field-grid two">
            <span className="field">
              <label htmlFor="new-user-username">Username</label>
              <input id="new-user-username" value={createForm.username} autoCapitalize="none" onChange={(event) => setCreateForm((current) => ({ ...current, username: event.target.value }))} required />
            </span>
            <span className="field">
              <label htmlFor="new-user-display">Nama tampilan</label>
              <input id="new-user-display" value={createForm.displayName} maxLength={80} onChange={(event) => setCreateForm((current) => ({ ...current, displayName: event.target.value }))} required />
            </span>
          </div>
          <div className="field-grid two">
            <span className="field">
              <label htmlFor="new-user-role">Role</label>
              <select id="new-user-role" value={createForm.role} onChange={(event) => setCreateForm((current) => ({ ...current, role: event.target.value as UserRole }))}>
                <option value="viewer">Viewer</option>
                <option value="rt">RT</option>
                <option value="bendahara">Bendahara</option>
              </select>
            </span>
            <span className="field">
              <label htmlFor="new-user-passphrase">Passphrase awal</label>
              <input id="new-user-passphrase" type="password" minLength={8} autoComplete="new-password" value={createForm.passphrase} onChange={(event) => setCreateForm((current) => ({ ...current, passphrase: event.target.value }))} required />
            </span>
          </div>
          <button className="primary-button" type="submit" disabled={pending}>Tambah akun</button>
        </fieldset>
      </form>

      {error && <p className="form-error" role="alert">{error}</p>}
      {message && <p className="form-success" role="status">{message}</p>}
      <div className="user-list">
        {rows.map((row) => (
          <article className="user-row" key={row.id}>
            <div>
              <strong>{row.displayName}</strong>
              <span>@{row.username}</span>
            </div>
            <label>
              Role
              <select value={row.role} onChange={(event) => void saveUser(row, { role: event.target.value as UserRole })}>
                <option value="viewer">Viewer</option>
                <option value="rt">RT</option>
                <option value="bendahara">Bendahara</option>
              </select>
            </label>
            <label>
              Status
              <select value={row.isActive ? 'aktif' : 'nonaktif'} onChange={(event) => void saveUser(row, { isActive: event.target.value === 'aktif' })}>
                <option value="aktif">Aktif</option>
                <option value="nonaktif">Nonaktif</option>
              </select>
            </label>
            <label>
              Reset passphrase
              <span className="reset-passphrase-inline">
                <input
                  type="password"
                  minLength={8}
                  autoComplete="new-password"
                  value={resetPassphrases[row.id] ?? ''}
                  onChange={(event) => setResetPassphrases((current) => ({ ...current, [row.id]: event.target.value }))}
                />
                <button type="button" className="quiet-button" onClick={() => void resetPassphrase(row)}>Reset</button>
              </span>
            </label>
          </article>
        ))}
      </div>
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

function TextField({ label, id, value, onChange, maxLength }: {
  label: string;
  id: string;
  value: string;
  onChange: (key: string, value: string) => void;
  maxLength?: number;
}) {
  return (
    <span className="field">
      <label htmlFor={id}>{label}</label>
      <input id={id} value={value} maxLength={maxLength} onChange={(event) => onChange(id, event.target.value)} />
    </span>
  );
}
