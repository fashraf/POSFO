import { useEffect, useState, type ReactNode } from 'react';
import { useDevice } from '../state/store';
import { deviceService } from '../state/service';
import { Pill, Sheet } from '../components/ui';
import { PrintCancelledError, printService } from '@/services/printService';
import { countOf } from '../strings';
import type { NativeDeviceInfo } from '@/lib/nativeApp';

/** Device, printing, language, and the sync queue. */
export default function Settings() {
  const {
    t, lang, setLang, theme, setTheme,
    autoPrint, setAutoPrint, confirmPayment, setConfirmPayment,
    online, pendingCount, failedCount, sync, syncing, lastSync, signOut, userName, branchName,
  } = useDevice();

  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<'ok' | 'cancelled' | 'failed' | null>(null);
  const [askingOut, setAskingOut] = useState(false);
  const [device, setDevice] = useState<NativeDeviceInfo | null>(null);

  useEffect(() => {
    void deviceService.deviceInfo().then(setDevice);
  }, []);

  /* A SUNMI till reports its built-in printer; anywhere else printing goes
     through the system dialog, which has no state to show until it opens. */
  const printerTone = !device?.sunmi ? 'mute' : device.printer === 'READY' ? 'ok' : 'warn';
  const printerLabel = !device?.sunmi
    ? lang === 'ar' ? 'نظام الطباعة' : 'System print'
    : device.printer === 'READY' ? t.connected : device.printer ?? t.disconnected;

  const testPrint = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      await printService.print(
        <div style={{ fontFamily: 'sans-serif', padding: '4mm', textAlign: 'center', fontSize: 12 }}>
          <p style={{ fontWeight: 700, fontSize: 14 }}>{t.appName}</p>
          <p>{t.testPrint}</p>
          <p>{branchName}</p>
          <p>{new Date().toLocaleString('en-GB')}</p>
          <p>--------------------------------</p>
        </div>,
      );
      setTestResult('ok');
    } catch (error) {
      setTestResult(error instanceof PrintCancelledError ? 'cancelled' : 'failed');
    } finally {
      setTesting(false);
    }
  };

  const syncedAt = lastSync
    ? new Date(lastSync).toLocaleTimeString(lang === 'ar' ? 'ar-SA-u-ca-gregory-nu-latn' : 'en-GB', { hour: '2-digit', minute: '2-digit' })
    : t.never;

  return (
    <>
      <header className="nz-head">
        <span className="nz-head-title">{t.settings}</span>
      </header>

      <div className="nz-body" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 11 }}>
        <Section title={t.deviceAndConnection}>
          {userName && (
            <Row label={t.user}>
              <span style={{ fontWeight: 600 }}>{userName}</span>
            </Row>
          )}
          {branchName && (
            <Row label={t.branch}>
              <span style={{ fontWeight: 600 }}>{branchName}</span>
            </Row>
          )}
          {device && (
            <>
              <Row label={t.model}>
                <span className="nz-amt">{`${device.manufacturer} ${device.model}`.trim()}</span>
              </Row>
              <Row label={t.appVersion}>
                <span className="nz-amt">{device.appVersion}</span>
              </Row>
            </>
          )}
          <Row label={t.connection}>
            <Pill tone={online ? 'ok' : 'bad'}>{online ? t.online : t.offline}</Pill>
          </Row>
          {/* The printer is reported separately from the connection: a device
              can be online with no paper in it. */}
          <Row label={t.printer}>
            <Pill tone={printerTone}>{printerLabel}</Pill>
          </Row>

          <button className="nz-btn nz-btn-ghost nz-btn-sm" style={{ marginBlockStart: 9 }} onClick={() => void testPrint()} disabled={testing}>
            {testing ? t.printing : t.testPrint}
          </button>
          {testResult != null && (
            <p
              style={{
                marginBlockStart: 7,
                color: testResult === 'ok' ? 'var(--nz-success)' : testResult === 'cancelled' ? 'var(--nz-text-2)' : 'var(--nz-danger)',
              }}
            >
              {testResult === 'ok' ? `✓ ${t.printed}` : testResult === 'cancelled' ? t.printCancelled : t.printFailed}
            </p>
          )}
        </Section>

        <Section title={t.orderSettings}>
          <Switch label={t.autoPrint} on={autoPrint} onChange={setAutoPrint} />
          <Switch label={t.confirmBeforePayment} on={confirmPayment} onChange={setConfirmPayment} />
        </Section>

        <Section title={t.language}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 7 }}>
            {(
              [
                ['ar', 'العربية'],
                ['en', 'English'],
              ] as const
            ).map(([k, label]) => (
              <button key={k} onClick={() => setLang(k)} className={`nz-btn nz-btn-sm ${lang === k ? '' : 'nz-btn-ghost'}`}>
                {label}
              </button>
            ))}
          </div>
        </Section>

        <Section title={t.appearance}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 7 }}>
            {(
              [
                ['light', t.light],
                ['dark', t.dark],
              ] as const
            ).map(([k, label]) => (
              <button key={k} onClick={() => setTheme(k)} className={`nz-btn nz-btn-sm ${theme === k ? '' : 'nz-btn-ghost'}`}>
                {label}
              </button>
            ))}
          </div>
        </Section>

        <Section title={t.dataSync}>
          {/* The time of the last full read from the server — and, beside it,
              that it did not all go through when some order was refused. A
              bare time read as "everything is fine" (QA N20). */}
          <Row label={t.lastSync}>
            <span className="nz-amt" style={{ color: failedCount ? 'var(--nz-danger)' : undefined }}>
              {syncedAt}
              {failedCount > 0 && ` · ${t.syncWithProblems}`}
            </span>
          </Row>
          <Row label={t.pendingOrders}>
            <span className="nz-amt" style={{ fontWeight: 700, color: pendingCount ? 'var(--nz-warning)' : 'var(--nz-text)' }}>
              {pendingCount}
            </span>
          </Row>
          {failedCount > 0 && (
            <Row label={t.failedOrders}>
              <span className="nz-amt" style={{ fontWeight: 700, color: 'var(--nz-danger)' }}>
                {failedCount}
              </span>
            </Row>
          )}

          <button className="nz-btn nz-btn-ghost nz-btn-sm" style={{ marginBlockStart: 9 }} onClick={() => void sync()} disabled={syncing || !online}>
            {syncing ? t.syncing : t.syncNow}
          </button>

          {/* An indeterminate bar while syncing — the queue length is known but
              the progress through it is not, and a fake percentage is worse
              than none. */}
          {syncing && (
            <div className="nz-bar" style={{ marginBlockStart: 9 }}>
              <span style={{ width: '40%' }} />
            </div>
          )}
        </Section>

        <button className="nz-btn nz-btn-ghost" style={{ color: 'var(--nz-danger)' }} onClick={() => setAskingOut(true)}>
          {t.signOut}
        </button>
      </div>

      {askingOut && (
        <Sheet title={t.signOut} onClose={() => setAskingOut(false)}>
          {/* Warned about, because signing out on a device with unsent orders
              is how a day's takings go missing. */}
          {pendingCount > 0 && (
            <p style={{ color: 'var(--nz-warning)', marginBlockEnd: 11 }}>
              {lang === 'ar'
                ? `${countOf(pendingCount, 'order', lang)} لم تتم مزامنتها بعد، وتبقى محفوظة على الجهاز.`
                : `${countOf(pendingCount, 'order', lang)} not synced yet. They stay saved on this device.`}
            </p>
          )}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 9 }}>
            <button className="nz-btn nz-btn-ghost" onClick={() => setAskingOut(false)}>
              {t.cancel}
            </button>
            <button className="nz-btn nz-btn-danger" onClick={() => void signOut()}>
              {t.signOut}
            </button>
          </div>
        </Sheet>
      )}
    </>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="nz-card" style={{ padding: 13 }}>
      <p style={{ fontWeight: 700, marginBlockEnd: 9, color: 'var(--nz-text-2)' }}>{title}</p>
      {children}
    </section>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="nz-total-row" style={{ paddingBlock: 4 }}>
      <span style={{ color: 'var(--nz-text-2)' }}>{label}</span>
      <span className="nz-total-fill" />
      {children}
    </div>
  );
}

function Switch({ label, on, onChange }: { label: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 11, paddingBlock: 7 }}>
      <span style={{ flex: 1 }}>{label}</span>
      <button className={`nz-toggle ${on ? 'nz-on' : ''}`} onClick={() => onChange(!on)} role="switch" aria-checked={on} aria-label={label}>
        <span />
      </button>
    </div>
  );
}
