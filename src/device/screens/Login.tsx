import { useEffect, useState, type FormEvent } from 'react';
import { isAuthSession, useAuth } from '@/features/auth/context/AuthContext';
import { useDevice } from '../state/store';
import { deviceService } from '../state/service';
import { Pill } from '../components/ui';
import type { NativeDeviceInfo } from '@/lib/nativeApp';

/**
 * Sign in. Also where the language is chosen, before anything else is read.
 *
 * The same sign-in as the web app — username, email or mobile and a password,
 * then a one-time code when the server asks for one (production does) — so a
 * cashier has one account, not a second "device" login.
 */
export default function Login() {
  const { t, lang, setLang, online } = useDevice();
  const auth = useAuth();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [device, setDevice] = useState<NativeDeviceInfo | null>(null);

  const awaitingCode = auth.pending?.purpose === 'login';

  useEffect(() => {
    void deviceService.deviceInfo().then(setDevice);
  }, []);

  const message = (e: unknown) => (e instanceof Error && e.message ? e.message : t.signInFailed);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      if (awaitingCode) {
        await auth.verifyOtp(code.trim());
      } else {
        const result = await auth.requestOtp(identifier.trim(), 'login', password);
        if (!isAuthSession(result)) setCode('');
      }
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="nz-body" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center', padding: 22 }}>
      <div style={{ textAlign: 'center', marginBlockEnd: 26 }}>
        <div
          style={{
            width: 54, height: 54, borderRadius: 15, background: 'var(--nz-primary)',
            color: 'var(--nz-primary-text)', display: 'grid', placeItems: 'center',
            margin: '0 auto 11px', fontWeight: 800, fontSize: 'var(--nz-size-lg)',
          }}
        >
          NZ
        </div>
        <p style={{ fontSize: 'var(--nz-size-xl)', fontWeight: 800 }}>{t.appName}</p>
        <p style={{ color: 'var(--nz-text-2)' }}>{t.tagline}</p>
      </div>

      <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        {awaitingCode ? (
          <div>
            <label className="nz-label" htmlFor="nz-otp">{t.otpTitle}</label>
            <input
              id="nz-otp"
              className={`nz-input nz-amt ${error ? 'nz-bad' : ''}`}
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
              placeholder={t.otpHint}
              inputMode="numeric"
              dir="ltr"
              autoComplete="one-time-code"
              maxLength={8}
              autoFocus
            />
          </div>
        ) : (
          <>
            <div>
              <label className="nz-label" htmlFor="nz-emp">{t.username}</label>
              <input
                id="nz-emp"
                className={`nz-input ${error ? 'nz-bad' : ''}`}
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                placeholder={t.usernameHint}
                /* Latin and left-to-right: a username or a mobile number is
                   not prose, and the Arabic keyboard would be the wrong one. */
                dir="ltr"
                autoCapitalize="none"
                autoCorrect="off"
                autoComplete="username"
              />
            </div>

            <div>
              <label className="nz-label" htmlFor="nz-pw">{t.password}</label>
              {/* Left-to-right like the field inside it, so the eye sits at the
                  end the padding was left for. */}
              <div style={{ position: 'relative' }} dir="ltr">
                <input
                  id="nz-pw"
                  className={`nz-input ${error ? 'nz-bad' : ''}`}
                  type={show ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={t.passwordHint}
                  dir="ltr"
                  autoComplete="current-password"
                  style={{ paddingInlineEnd: 46 }}
                />
                <button
                  type="button"
                  onClick={() => setShow(!show)}
                  aria-label={show ? 'Hide password' : 'Show password'}
                  style={{
                    position: 'absolute', insetInlineEnd: 4, insetBlockStart: 4, width: 40, height: 40,
                    border: 0, background: 'none', color: 'var(--nz-text-3)', cursor: 'pointer',
                    fontSize: 'var(--nz-size)',
                  }}
                >
                  {show ? '◎' : '◉'}
                </button>
              </div>
            </div>
          </>
        )}

        {error && <p className="nz-err" role="alert">{error}</p>}

        <button type="submit" className="nz-btn" disabled={busy || (awaitingCode ? code.length < 4 : !identifier.trim() || !password)}>
          {busy ? t.signingIn : awaitingCode ? t.verify : t.signIn}
        </button>

        {awaitingCode && (
          <button type="button" className="nz-btn nz-btn-ghost nz-btn-sm" onClick={() => { auth.clearPending(); setError(''); }}>
            {t.back}
          </button>
        )}
      </form>

      <div
        style={{
          marginBlockStart: 26, paddingBlockStart: 16, borderBlockStart: '1px dotted var(--nz-line)',
          display: 'flex', alignItems: 'center', gap: 9, flexWrap: 'wrap',
        }}
      >
        {/* The language switch stays visible before sign-in — the person
            reading this screen may not read the other language at all. */}
        <button
          type="button"
          onClick={() => setLang(lang === 'ar' ? 'en' : 'ar')}
          className="nz-btn nz-btn-ghost nz-btn-sm"
          style={{ width: 'auto' }}
        >
          {lang === 'ar' ? 'English' : 'العربية'}
        </button>

        {/* Connection shown before sign-in, so a failure is not mistaken for a
            wrong password. */}
        <Pill tone={online ? 'ok' : 'bad'}>{online ? t.online : t.offline}</Pill>

        {device && (
          <span style={{ marginInlineStart: 'auto', color: 'var(--nz-text-3)' }}>
            {t.device}: <span className="nz-amt">{device.model}</span>
          </span>
        )}
      </div>
    </div>
  );
}
