import { useState, type CSSProperties } from 'react';
import { useDevice } from '../state/store';
import { Sheet } from './ui';

/**
 * Cash orders taken offline that wait for the branch's drawer.
 *
 * The server takes no cash sale while the drawer is closed. An order taken
 * offline could not know; instead of failing it as refused, the till keeps
 * it and says so here. Whoever may open the drawer can do it from here, and
 * the orders go at once; anyone else is told to ask, and they go by
 * themselves once the drawer is opened (here or on the web).
 */
export function DrawerWait({ style }: { style?: CSSProperties }) {
  const { t, drawerWaitCount, canOpenDrawer, openDrawer, online } = useDevice();
  const [asking, setAsking] = useState(false);
  const [cash, setCash] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  if (drawerWaitCount === 0) return null;

  const open = async () => {
    setBusy(true);
    setError('');
    try {
      await openDrawer(Math.round((parseFloat(cash.replace(/[^\d.]/g, '')) || 0) * 100));
      setAsking(false);
      setCash('');
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : t.placeFailed);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="status"
      style={{ margin: '0 0 9px', padding: '9px 11px', borderRadius: 10, background: 'var(--nz-warning-bg)', ...style }}
    >
      <p style={{ fontWeight: 700, color: 'var(--nz-warning)' }}>
        {t.drawerWait}: <span className="nz-amt">{drawerWaitCount}</span>
      </p>
      <p style={{ marginBlockStart: 3, color: 'var(--nz-text-2)' }}>{canOpenDrawer ? t.drawerWaitCan : t.drawerWaitAsk}</p>
      {canOpenDrawer && online && (
        <button
          className="nz-btn nz-btn-ghost nz-btn-sm"
          style={{ width: 'auto', marginBlockStart: 7 }}
          onClick={() => setAsking(true)}
        >
          {t.openDrawer}
        </button>
      )}

      {asking && (
        <Sheet title={t.openDrawer} onClose={() => setAsking(false)}>
          <label className="nz-label" htmlFor="nz-wait-opening">{t.openingCash}</label>
          <input
            id="nz-wait-opening"
            className="nz-input nz-amt"
            value={cash}
            onChange={(e) => setCash(e.target.value)}
            inputMode="decimal"
            dir="ltr"
            placeholder="0.00"
            autoFocus
          />
          {error && (
            <p className="nz-err" role="alert">
              {error}
            </p>
          )}
          <div className="nz-halves" style={{ marginBlockStart: 14 }}>
            <button className="nz-btn nz-btn-ghost" onClick={() => setAsking(false)}>
              {t.cancel}
            </button>
            <button className="nz-btn" disabled={busy} onClick={() => void open()}>
              {busy ? t.opening : t.openDrawer}
            </button>
          </div>
        </Sheet>
      )}
    </div>
  );
}
