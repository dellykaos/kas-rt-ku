import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, ApiError } from './api';

type PassphraseForm = {
  current: string;
  next: string;
  confirm: string;
};

type InvalidField = 'current' | 'new' | null;
type FocusTarget = InvalidField | 'button';

const emptyPassphraseForm: PassphraseForm = {
  current: '',
  next: '',
  confirm: ''
};

type AccountSecurityProps = {
  demoMode: boolean;
  onSessionExpired: () => void;
  standalone?: boolean;
};

function AccountSecurityPanel({ demoMode, onSessionExpired, title }: AccountSecurityProps & { title: string }) {
  const [form, setForm] = useState<PassphraseForm>(emptyPassphraseForm);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [pending, setPending] = useState(false);
  const [invalidField, setInvalidField] = useState<InvalidField>(null);
  const [confirmInvalid, setConfirmInvalid] = useState(false);
  const [focusRequest, setFocusRequest] = useState<{ target: FocusTarget; id: number } | null>(null);
  const pendingRef = useRef(false);
  const focusRequestIdRef = useRef(0);
  const currentRef = useRef<HTMLInputElement | null>(null);
  const newRef = useRef<HTMLInputElement | null>(null);
  const submitRef = useRef<HTMLButtonElement | null>(null);

  function update(key: keyof PassphraseForm, value: string) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  function requestFocus(target: FocusTarget) {
    focusRequestIdRef.current += 1;
    setFocusRequest({ target, id: focusRequestIdRef.current });
  }

  useEffect(() => {
    if (!focusRequest || pending) {
      return;
    }
    if (focusRequest.target === 'current') {
      currentRef.current?.focus();
    } else if (focusRequest.target === 'new') {
      newRef.current?.focus();
    } else {
      submitRef.current?.focus();
    }
  }, [focusRequest, pending]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pendingRef.current) {
      return;
    }

    const values = { ...form };
    setForm(emptyPassphraseForm);
    setError('');
    setSuccess('');
    setInvalidField(null);
    setConfirmInvalid(false);

    if (values.next !== values.confirm) {
      setError('Konfirmasi passphrase tidak sama.');
      setInvalidField('new');
      setConfirmInvalid(true);
      requestFocus('new');
      return;
    }

    pendingRef.current = true;
    setPending(true);
    try {
      await api<{ ok: true }>('/api/auth/change-passphrase', {
        method: 'POST',
        headers: { 'x-kasrt-request': 'change-passphrase' },
        body: JSON.stringify({
          currentPassphrase: values.current,
          newPassphrase: values.next
        })
      });
      setSuccess('Passphrase sudah diganti. Perangkat lain yang masuk dengan akun ini sudah dikeluarkan.');
      requestFocus('button');
    } catch (caught) {
      const apiError = caught instanceof ApiError ? caught : null;
      setError(apiError ? apiError.message : 'Tidak dapat terhubung ke server.');
      let target: InvalidField = null;
      if (apiError?.status === 400 && (apiError.field === 'current' || apiError.field === 'new')) {
        target = apiError.field;
      } else if (apiError?.status === 429) {
        target = 'current';
      }
      setInvalidField(target);
      requestFocus(target ?? 'button');
      if (apiError?.status === 401) {
        onSessionExpired();
      }
    } finally {
      pendingRef.current = false;
      setPending(false);
    }
  }

  return (
    <section className="panel account-security" id="keamanan-akun" aria-labelledby="account-security-title">
      <h2 id="account-security-title">{title}</h2>
      {demoMode ? (
        <p className="account-security__note">Ganti passphrase tidak tersedia di mode demo.</p>
      ) : (
        <>
          <p className="field-help">Ganti passphrase akun Anda. Perangkat lain yang sedang masuk dengan akun ini akan dikeluarkan, perangkat ini tetap masuk.</p>
          <form onSubmit={submit}>
            <div className="field field--current">
              <label htmlFor="current_passphrase">Passphrase saat ini</label>
              <input
                ref={currentRef}
                id="current_passphrase"
                type="password"
                autoComplete="current-password"
                value={form.current}
                onChange={(event) => update('current', event.target.value)}
                disabled={pending}
                aria-invalid={invalidField === 'current' ? 'true' : undefined}
                aria-errormessage={invalidField === 'current' ? 'account-security-error' : undefined}
                required
              />
            </div>
            <div className="field-grid-two">
              <div className="field">
                <label htmlFor="new_passphrase">Passphrase baru</label>
                <input
                  ref={newRef}
                  id="new_passphrase"
                  type="password"
                  autoComplete="new-password"
                  value={form.next}
                  onChange={(event) => update('next', event.target.value)}
                  disabled={pending}
                  aria-describedby="new_passphrase-help"
                  aria-invalid={invalidField === 'new' ? 'true' : undefined}
                  aria-errormessage={invalidField === 'new' ? 'account-security-error' : undefined}
                  required
                />
                <p className="field-help" id="new_passphrase-help">Minimal 8 karakter.</p>
              </div>
              <div className="field">
                <label htmlFor="confirm_passphrase">Ulangi passphrase baru</label>
                <input
                  id="confirm_passphrase"
                  type="password"
                  autoComplete="new-password"
                  value={form.confirm}
                  onChange={(event) => update('confirm', event.target.value)}
                  disabled={pending}
                  aria-invalid={confirmInvalid ? 'true' : undefined}
                  aria-errormessage={confirmInvalid ? 'account-security-error' : undefined}
                  required
                />
              </div>
            </div>
            {error && <p className="form-error" role="alert" id="account-security-error">{error}</p>}
            {success && <p className="form-success" role="status" id="account-security-success">{success}</p>}
            <div className="button-row">
              <button ref={submitRef} className="primary-button" type="submit" disabled={pending}>
                {pending ? 'Mengganti…' : 'Ganti passphrase'}
              </button>
            </div>
          </form>
        </>
      )}
    </section>
  );
}

export default function AccountSecuritySettings(props: AccountSecurityProps) {
  const panel = <AccountSecurityPanel {...props} title={props.standalone ? 'Ganti passphrase' : 'Keamanan akun'} />;
  if (!props.standalone) {
    return panel;
  }
  return (
    <section className="page-section account-page" aria-labelledby="account-page-title">
      <header className="page-heading">
        <p className="eyebrow">Akun saya</p>
        <h1 id="account-page-title">Keamanan akun</h1>
      </header>
      {panel}
    </section>
  );
}
