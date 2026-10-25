import { useEffect, type ReactNode } from 'react';
import { useDevice } from '../state/store';
import { money, type DeviceTotals } from '../state/service';

/**
 * A money amount.
 *
 * Always Latin digits, always left-to-right, with the currency on the side the
 * language expects. Isolated from the surrounding text so a total never gets
 * reordered by the bidi algorithm — which is how "25.00" becomes "00.25".
 */
export function Money({ halalas, className = '' }: { halalas: number; className?: string }) {
  const { t, lang } = useDevice();
  return (
    <span className={`nz-amt ${className}`}>
      {lang === 'ar' ? `${money(halalas)} ${t.sar}` : `${t.sar} ${money(halalas)}`}
    </span>
  );
}

export function Stepper({ qty, onChange, max }: { qty: number; onChange: (qty: number) => void; max?: number | null }) {
  const { t } = useDevice();
  return (
    <span className="nz-step" onClick={(e) => e.stopPropagation()}>
      <button type="button" onClick={() => onChange(qty - 1)} aria-label={t.remove}>
        −
      </button>
      <span className="nz-step-n nz-amt">{qty}</span>
      <button type="button" onClick={() => onChange(qty + 1)} disabled={max != null && qty >= max} aria-label={t.add}>
        +
      </button>
    </span>
  );
}

export type Tone = 'ok' | 'warn' | 'bad' | 'mute';

export function Pill({ tone = 'mute', children }: { tone?: Tone; children: ReactNode }) {
  return (
    <span className={`nz-pill nz-pill-${tone}`}>
      <span className="nz-dot" style={{ background: 'currentColor' }} />
      {children}
    </span>
  );
}

export function Empty({ title, hint, action }: { title: string; hint?: string; action?: ReactNode }) {
  return (
    <div className="nz-empty">
      <p style={{ fontWeight: 600, color: 'var(--nz-text-2)' }}>{title}</p>
      {hint && <p>{hint}</p>}
      {action}
    </div>
  );
}

/**
 * A bottom sheet, for confirmations.
 *
 * It rises from the bottom because that is where the thumb already is; a
 * centred dialog on a handheld means reaching across the screen.
 */
export function Sheet({ title, children, onClose }: { title?: ReactNode; children: ReactNode; onClose: () => void }) {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [onClose]);

  return (
    <div className="nz-scrim" onClick={onClose} role="dialog" aria-modal="true">
      <div className="nz-sheet" onClick={(e) => e.stopPropagation()}>
        {title && <p style={{ fontSize: 'var(--nz-size-lg)', fontWeight: 700, marginBlockEnd: 9 }}>{title}</p>}
        {children}
      </div>
    </div>
  );
}

/** Totals, with the dotted leaders the wireframe asks for. */
export function Totals({ totals, grandLabel }: { totals: DeviceTotals; grandLabel?: string }) {
  const { t } = useDevice();
  return (
    <div className="nz-totals">
      <div className="nz-total-row">
        <span>{t.items}</span>
        <span className="nz-total-fill" />
        <span className="nz-amt">{totals.count}</span>
      </div>
      <div className="nz-total-row">
        <span>{t.subtotal}</span>
        <span className="nz-total-fill" />
        <Money halalas={totals.subtotalH} />
      </div>
      {totals.discountH > 0 && (
        <div className="nz-total-row">
          <span>{t.discount}</span>
          <span className="nz-total-fill" />
          <Money halalas={-totals.discountH} />
        </div>
      )}
      <div className="nz-total-row">
        <span>{t.vat}</span>
        <span className="nz-total-fill" />
        <Money halalas={totals.vatH} />
      </div>
      <div className="nz-total-row nz-total-grand" style={{ borderBlockStart: '1px solid var(--nz-line)' }}>
        <span>{grandLabel ?? t.total}</span>
        <span className="nz-total-fill" />
        <Money halalas={totals.totalH} />
      </div>
    </div>
  );
}

/** The status strip in the header: connection, and anything still unsynced. */
export function Status() {
  const { t, online, pendingCount, syncing } = useDevice();
  return (
    <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center', marginInlineStart: 'auto' }}>
      {pendingCount > 0 && <Pill tone="warn">{syncing ? t.syncing : `${pendingCount}`}</Pill>}
      <Pill tone={online ? 'ok' : 'bad'}>{online ? t.online : t.offline}</Pill>
    </span>
  );
}

export type Tab = 'home' | 'new' | 'orders' | 'more';

export function Nav({ tab, onTab }: { tab: Tab; onTab: (tab: Tab) => void }) {
  const { t } = useDevice();
  const tabs: [Tab, string][] = [
    ['home', t.home],
    ['new', t.newOrder],
    ['orders', t.orders],
    ['more', t.more],
  ];

  return (
    <nav className="nz-nav">
      {tabs.map(([key, label]) => (
        <button key={key} onClick={() => onTab(key)} className={tab === key ? 'nz-on' : ''}>
          {label}
          <span className="nz-nav-dot" />
        </button>
      ))}
    </nav>
  );
}

/** Status of an order, in words. */
export function orderStatusPill(order: { status: 'paid' | 'voided' | 'returned' }, t: ReturnType<typeof useDevice>['t']) {
  if (order.status === 'voided') return <Pill tone="bad">{t.voided}</Pill>;
  if (order.status === 'returned') return <Pill tone="warn">{t.returned}</Pill>;
  return <Pill tone="ok">{t.paid}</Pill>;
}
