import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useDevice } from '../state/store';
import { money, type DeviceOrder, type DeviceTotals, type ShownMethod } from '../state/service';
import { provisionalRef } from '@/features/printing/ProvisionalReceipt';
import { countOf } from '../strings';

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
      {/* Not disabled at the stock limit: the tap goes through so the screen
          can say why nothing was added (QA N22), instead of a dead button. */}
      <button
        type="button"
        onClick={() => onChange(qty + 1)}
        aria-label={t.add}
        style={max != null && qty >= max ? { opacity: 0.45 } : undefined}
      >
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
        <ItemCount n={totals.count} />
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
  const { t, online, pendingCount, failedCount, syncing } = useDevice();
  return (
    <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center', marginInlineStart: 'auto' }}>
      {failedCount > 0 && <Pill tone="bad">{`${t.failed} · ${failedCount}`}</Pill>}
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

type T = ReturnType<typeof useDevice>['t'];

/** Status of an order, in words. */
export function orderStatusPill(order: Pick<DeviceOrder, 'status'>, t: T) {
  if (order.status === 'voided') return <Pill tone="bad">{t.voided}</Pill>;
  if (order.status === 'returned') return <Pill tone="warn">{t.returned}</Pill>;
  if (order.status === 'partially_returned') return <Pill tone="warn">{t.partiallyReturned}</Pill>;
  return <Pill tone="ok">{t.paid}</Pill>;
}

/** Where the order is between the phone and the server, in words. */
export function syncPill(order: Pick<DeviceOrder, 'syncState' | 'issue' | 'waitingForDrawer'>, t: T) {
  if (order.syncState === 'failed') return <Pill tone="bad">{t.failed}</Pill>;
  if (order.syncState === 'refunded') return <Pill tone="mute">{t.refundedIssue}</Pill>;
  if (order.syncState === 'pending') return <Pill tone="warn">{order.waitingForDrawer ? t.waitingDrawer : t.pending}</Pill>;
  return <Pill tone="ok">{t.synced}</Pill>;
}

/** How it was paid, as the server recorded it — credit is not cash (QA N18). */
export function methodLabel(method: ShownMethod, t: T): string {
  return t[method];
}

/**
 * The order's name on screen: its invoice number once the server has it;
 * before that, the words «إيصال مؤقت» and a reference that is plainly not an
 * invoice number (QA N21: «#sal-1793» read as one).
 */
export function OrderTitle({ order }: { order: Pick<DeviceOrder, 'id' | 'localId'> }) {
  const { t } = useDevice();
  if (order.id) return <span className="nz-amt" style={{ fontWeight: 700 }}>#{order.id}</span>;
  return (
    <span style={{ fontWeight: 700 }}>
      {t.provisional}{' '}
      <span className="nz-amt" style={{ fontWeight: 500, color: 'var(--nz-text-3)' }}>
        {provisionalRef(order.localId)}
      </span>
    </span>
  );
}

/**
 * "3 أصناف", with the Arabic plural forms. Not .nz-amt: a phrase follows the
 * language's direction (the number on the right in Arabic), only the digits
 * themselves stay Latin.
 */
export function ItemCount({ n }: { n: number }) {
  const { lang } = useDevice();
  return <span style={{ unicodeBidi: 'isolate', whiteSpace: 'nowrap' }}>{countOf(n, 'item', lang)}</span>;
}

/**
 * What was refused and what happens now, for an order the server would not
 * take: the reason in the server's words, and that the manager has it.
 */
export function SyncProblem({ order }: { order: DeviceOrder }) {
  const { t } = useDevice();
  if (order.syncState !== 'failed' && order.syncState !== 'refunded') return null;
  const issue = order.issue;
  return (
    <div
      role="status"
      style={{
        marginBlockStart: 7, padding: '7px 9px', borderRadius: 8,
        background: order.syncState === 'failed' ? 'var(--nz-danger-bg)' : 'var(--nz-line-soft)',
        color: order.syncState === 'failed' ? 'var(--nz-danger)' : 'var(--nz-text-2)',
      }}
    >
      {issue?.errorMessage && (
        <p>
          <b>{t.refusedReason}:</b> {issue.errorMessage}
        </p>
      )}
      {order.syncState === 'failed' ? (
        <p style={{ marginBlockStart: 3 }}>
          {issue?.issueId ? `✓ ${t.managerNotified}` : t.notifyPending}
          {' — '}
          {t.failedHint}
        </p>
      ) : (
        <p style={{ marginBlockStart: 3 }}>
          {t.refundedHint}
          {issue?.note ? ` ${issue.note}` : ''}
        </p>
      )}
    </div>
  );
}

/**
 * A scroll region that refreshes when pulled down from the top.
 *
 * Touch only, and only from scrollTop 0, so it never fights the list's own
 * scrolling. The pull is damped and capped; past the threshold it says
 * «أفلت للتحديث», and on release runs `onRefresh` with «جارٍ التحديث…» shown.
 */
export function PullRefresh({
  onRefresh,
  children,
  style,
}: {
  onRefresh: () => Promise<void>;
  children: ReactNode;
  style?: React.CSSProperties;
}) {
  const { t } = useDevice();
  const box = useRef<HTMLDivElement>(null);
  const start = useRef<number | null>(null);
  const [pull, setPull] = useState(0);
  const [busy, setBusy] = useState(false);
  const THRESHOLD = 64;

  const onTouchStart = (e: React.TouchEvent) => {
    start.current = !busy && (box.current?.scrollTop ?? 0) <= 0 ? e.touches[0].clientY : null;
  };
  const onTouchMove = (e: React.TouchEvent) => {
    if (start.current == null) return;
    const dy = e.touches[0].clientY - start.current;
    setPull(dy > 0 ? Math.min(96, dy * 0.5) : 0);
  };
  const onTouchEnd = async () => {
    const pulled = pull;
    start.current = null;
    setPull(0);
    if (pulled < THRESHOLD || busy) return;
    setBusy(true);
    try {
      await onRefresh();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      ref={box}
      className="nz-body"
      style={style}
      onTouchStart={onTouchStart}
      onTouchMove={onTouchMove}
      onTouchEnd={() => void onTouchEnd()}
    >
      {(pull > 0 || busy) && (
        <p
          aria-live="polite"
          style={{
            textAlign: 'center', color: 'var(--nz-text-3)', fontSize: 'var(--nz-size-sm, 13px)',
            height: busy ? 28 : pull, lineHeight: busy ? '28px' : `${pull}px`, overflow: 'hidden', flexShrink: 0,
          }}
        >
          {busy ? t.refreshing : pull >= THRESHOLD ? t.releaseToRefresh : t.pullToRefresh}
        </p>
      )}
      {children}
    </div>
  );
}

/**
 * Returned and net, for an order with credit notes against it — the phone
 * showed INV-1016 as paid 23.00 while the web said partly returned (QA F01).
 */
export function NetOfReturns({ order }: { order: Pick<DeviceOrder, 'returnedH' | 'totalH' | 'status'> }) {
  const { t } = useDevice();
  if (!order.returnedH || order.returnedH <= 0) return null;
  return (
    <span style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap', color: 'var(--nz-text-2)' }}>
      <span style={{ color: 'var(--nz-warning)' }}>
        {t.returnedAmount} <Money halalas={-order.returnedH} />
      </span>
      <span>·</span>
      <span style={{ fontWeight: 700, color: 'var(--nz-text)' }}>
        {t.net} <Money halalas={Math.max(0, order.totalH - order.returnedH)} />
      </span>
    </span>
  );
}
