import { useCallback, useEffect, useState } from 'react';
import { useDevice } from '../state/store';
import { deviceService } from '../state/service';
import { Money, Pill, Status, orderStatusPill } from '../components/ui';
import { useSession } from '@/contexts/SessionContext';

interface Summary {
  salesH: number;
  transactions: number;
  averageH: number;
}

/**
 * The day so far, and the way into a new order.
 *
 * Three figures and the last few orders — enough for a cashier to check the
 * till is working and see what went through, without becoming the web
 * dashboard on a five-inch screen.
 */
export default function Home({ onNewOrder, onOrders }: { onNewOrder: () => void; onOrders: () => void }) {
  const { t, lang, userName, branchName, orders, pendingCount } = useDevice();
  const session = useSession();
  const branchId = session.activeBranch?.id ?? null;

  const [summary, setSummary] = useState<Summary | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');

  const load = useCallback(async () => {
    setState('loading');
    try {
      setSummary(await deviceService.todaySummary(branchId));
      setState('ready');
    } catch {
      setState('error');
    }
  }, [branchId]);

  /* Refreshed whenever the order list changes, so a sale just taken shows up
     in the figures when the cashier comes back here. */
  useEffect(() => {
    void load();
  }, [load, orders.length]);

  const recent = orders.slice(0, 5);
  const locale = lang === 'ar' ? 'ar-SA-u-ca-gregory-nu-latn' : 'en-GB';

  return (
    <>
      <header className="nz-head">
        <span className="nz-head-title">{t.home}</span>
        <Status />
      </header>

      <div className="nz-body" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 11 }}>
        <div>
          <p style={{ fontSize: 'var(--nz-size-lg)', fontWeight: 800 }}>{userName}</p>
          {branchName && <p style={{ color: 'var(--nz-text-2)' }}>{branchName}</p>}
        </div>

        <section className="nz-card" style={{ padding: 13 }}>
          <div style={{ display: 'flex', alignItems: 'baseline', marginBlockEnd: 9 }}>
            <p style={{ fontWeight: 700, color: 'var(--nz-text-2)' }}>{t.last24h}</p>
            {state === 'error' && (
              <button
                className="nz-btn nz-btn-ghost nz-btn-sm"
                style={{ width: 'auto', minHeight: 30, marginInlineStart: 'auto' }}
                onClick={() => void load()}
              >
                {t.retry}
              </button>
            )}
          </div>

          <div className="nz-thirds">
            <div className="nz-figure nz-figure-ok">
              <p>{t.todaySales}</p>
              <p>{summary ? <Money halalas={summary.salesH} /> : '—'}</p>
            </div>
            <div className="nz-figure">
              <p>{t.todayOrders}</p>
              <p className="nz-amt">{summary ? summary.transactions : '—'}</p>
            </div>
            <div className="nz-figure">
              <p>{t.averageOrder}</p>
              <p>{summary ? <Money halalas={summary.averageH} /> : '—'}</p>
            </div>
          </div>

          {pendingCount > 0 && (
            <p style={{ marginBlockStart: 9, color: 'var(--nz-warning)' }}>
              {t.pendingOrders}: <span className="nz-amt">{pendingCount}</span>
            </p>
          )}
        </section>

        <section className="nz-card" style={{ padding: 0 }}>
          <div style={{ display: 'flex', alignItems: 'baseline', padding: '11px 13px 4px' }}>
            <p style={{ fontWeight: 700, color: 'var(--nz-text-2)' }}>{t.recentOrders}</p>
            {orders.length > 0 && (
              <button
                onClick={onOrders}
                style={{
                  marginInlineStart: 'auto', background: 'none', border: 0, color: 'var(--nz-primary)',
                  fontFamily: 'inherit', fontSize: 'inherit', fontWeight: 600, cursor: 'pointer',
                }}
              >
                {t.seeAll}
              </button>
            )}
          </div>

          {recent.map((o, i) => (
            <div
              key={o.localId}
              style={{ padding: '9px 13px', borderBlockEnd: i < recent.length - 1 ? '1px dotted var(--nz-line)' : 0 }}
            >
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 9 }}>
                <span className="nz-amt" style={{ fontWeight: 700 }}>#{o.id ?? o.localId.slice(0, 8)}</span>
                <span className="nz-amt" style={{ color: 'var(--nz-text-3)' }}>
                  {new Date(o.at).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })}
                </span>
                <span className="nz-total-fill" />
                <Money halalas={o.totalH} className="nz-item-price" />
              </div>
              <div style={{ display: 'flex', gap: 6, marginBlockStart: 5, flexWrap: 'wrap' }}>
                <Pill tone="mute">{t[o.payment.method]}</Pill>
                {orderStatusPill(o, t)}
                {!o.synced && <Pill tone="warn">{t.pending}</Pill>}
              </div>
            </div>
          ))}

          {recent.length === 0 && (
            <p style={{ padding: '9px 13px 14px', color: 'var(--nz-text-3)' }}>{t.noOrdersHint}</p>
          )}
        </section>
      </div>

      <div className="nz-foot">
        <button className="nz-btn nz-btn-order" onClick={onNewOrder}>
          {t.newOrder}
        </button>
      </div>
    </>
  );
}
