import { useMemo, useState } from 'react';
import { useDevice } from '../state/store';
import { DrawerWait } from '../components/DrawerWait';
import { deviceService, type DeviceOrder } from '../state/service';
import { provisionalRef } from '@/features/printing/ProvisionalReceipt';
import {
  ItemCount,
  Money,
  NetOfReturns,
  OrderTitle,
  Pill,
  PullRefresh,
  Sheet,
  Status,
  SyncProblem,
  methodLabel,
  orderStatusPill,
  syncPill,
} from '../components/ui';
import type { PrintResult } from '../state/store';

type DateFilter = 'all' | 'today' | 'yesterday' | 'week';
/* Every way a sale can be paid, not only the three the phone takes: credit and
   bank sales from the web till are in this list too (QA N18). `mixed` covers
   cash + card and any other split. */
type MethodFilter = 'all' | 'cash' | 'card' | 'credit' | 'bank' | 'mixed';
interface Filters {
  date: DateFilter;
  method: MethodFilter;
  status: 'all' | 'synced' | 'pending' | 'failed';
}

const NO_FILTERS: Filters = { date: 'all', method: 'all', status: 'all' };
const DATES: DateFilter[] = ['all', 'today', 'yesterday', 'week'];

/** The branch's recent orders, with anything still waiting to sync first. */
export default function Orders({ onNewOrder }: { onNewOrder: () => void }) {
  const { t, lang, orders, ordersState, reloadOrders, sync, online, print: printOrder } = useDevice();
  const [q, setQ] = useState('');
  const [filtering, setFiltering] = useState(false);
  const [open, setOpen] = useState<DeviceOrder | null>(null);
  const [loadingLines, setLoadingLines] = useState(false);
  const [printing, setPrinting] = useState(false);
  const [printed, setPrinted] = useState<PrintResult | null>(null);

  const [f, setF] = useState<Filters>(NO_FILTERS);
  const active = Object.values(f).filter((v) => v !== 'all').length;

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const startOfDay = (d: string | number) => {
      const x = new Date(d);
      x.setHours(0, 0, 0, 0);
      return x.getTime();
    };
    const today = startOfDay(Date.now());

    return orders.filter((o) => {
      const day = startOfDay(o.at);
      if (f.date === 'today' && day !== today) return false;
      if (f.date === 'yesterday' && day !== today - 864e5) return false;
      if (f.date === 'week' && day < today - 6 * 864e5) return false;

      const method = o.payment.method === 'both' ? 'mixed' : o.payment.method;
      if (f.method !== 'all' && method !== f.method) return false;
      if (f.status === 'synced' && !o.synced) return false;
      if (f.status === 'pending' && o.syncState !== 'pending') return false;
      if (f.status === 'failed' && o.syncState !== 'failed' && o.syncState !== 'refunded') return false;

      if (!needle) return true;
      const id = `${o.id ?? ''}${o.localId}${o.id ? '' : provisionalRef(o.localId)}`.toLowerCase();
      return id.includes(needle) || o.lines.some((l) => l.ar.toLowerCase().includes(needle) || l.en.toLowerCase().includes(needle));
    });
  }, [orders, q, f]);

  const locale = lang === 'ar' ? 'ar-SA-u-ca-gregory-nu-latn' : 'en-GB';

  /**
   * Clock time, the day, and how long ago.
   *
   * All three, because "12:30" alone does not say which day and "20 min ago"
   * alone does not survive being read an hour later.
   */
  const clock = (iso: string) =>
    new Date(iso).toLocaleTimeString(lang === 'ar' ? 'ar-SA-u-ca-gregory-nu-latn' : 'en-GB', { hour: '2-digit', minute: '2-digit' });
  const stamp = (iso: string) => {
    const d = new Date(iso);
    const mins = Math.round((Date.now() - d.getTime()) / 60000);
    const ago =
      mins < 1
        ? t.justNow
        : mins < 60
          ? `${mins} ${t.minAgo}`
          : mins < 1440
            ? `${Math.round(mins / 60)} ${t.hrAgo}`
            : `${Math.round(mins / 1440)} ${t.dayAgo}`;

    return {
      time: d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' }),
      day: d.toLocaleDateString(locale, { weekday: 'long', day: '2-digit', month: 'short', year: 'numeric' }),
      ago,
    };
  };

  /* The list carries headers only; the lines are fetched when one is opened. */
  const openOrder = async (o: DeviceOrder) => {
    setOpen(o);
    setPrinted(null);
    if (o.saleId && o.lines.length === 0) {
      setLoadingLines(true);
      try {
        const full = await deviceService.order(o.saleId, o.localId);
        setOpen((cur) => (cur?.localId === o.localId ? full : cur));
      } catch {
        /* The header is still worth showing. */
      } finally {
        setLoadingLines(false);
      }
    }
  };

  const print = async (order: DeviceOrder) => {
    setPrinting(true);
    setPrinted(null);
    setPrinted(await printOrder(order));
    setPrinting(false);
  };

  const filterLabel = (m: MethodFilter) => (m === 'all' ? t.all : methodLabel(m, t));

  return (
    <>
      <header className="nz-head">
        <span className="nz-head-title">{t.myOrders}</span>
        <Status />
      </header>

      {/* Search and a filter button — the filters themselves live in a sheet
          so they take no space on a screen that is mostly list. */}
      <div style={{ padding: '9px 12px', background: 'var(--nz-surface)', borderBlockEnd: '1px solid var(--nz-line)' }}>
        <div style={{ display: 'flex', gap: 9 }}>
          <input
            className="nz-input"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={t.searchOrders}
            aria-label={t.searchOrders}
            style={{ minHeight: 42 }}
          />
          <button
            onClick={() => setFiltering(true)}
            className={`nz-btn ${active ? '' : 'nz-btn-ghost'}`}
            style={{ width: 'auto', minHeight: 42, paddingInline: 15, flexShrink: 0 }}
          >
            {t.filter}
            {active > 0 && <span className="nz-amt"> ({active})</span>}
          </button>
        </div>
      </div>

      {/* Pull down to sync and read the list again. */}
      <PullRefresh onRefresh={() => (online ? sync() : reloadOrders())}>
        <DrawerWait style={{ margin: '9px 12px 0' }} />
        {ordersState === 'loading' && orders.length === 0 && (
          <p style={{ padding: 32, textAlign: 'center', color: 'var(--nz-text-3)' }}>{t.loading}</p>
        )}

        {ordersState === 'error' && (
          <div className="nz-empty">
            <p style={{ fontWeight: 600, color: 'var(--nz-text-2)' }}>{t.loadFailed}</p>
            <button className="nz-btn nz-btn-ghost nz-btn-sm" style={{ width: 'auto' }} onClick={() => void reloadOrders()}>
              {t.retry}
            </button>
          </div>
        )}

        {shown.map((o) => {
          const s = stamp(o.at);
          return (
            <button
              key={o.localId}
              onClick={() => void openOrder(o)}
              style={{
                width: '100%', textAlign: 'start', background: 'none', border: 0,
                borderBlockEnd: '1px dotted var(--nz-line)', padding: '11px 14px',
                fontFamily: 'inherit', fontSize: 'inherit', color: 'inherit', cursor: 'pointer',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 9 }}>
                <OrderTitle order={o} />
                <span className="nz-total-fill" />
                <span className="nz-amt" style={{ color: 'var(--nz-text-3)' }}>{s.time}</span>
              </div>
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 9, marginBlockStart: 3 }}>
                <span style={{ color: 'var(--nz-text-2)' }}>
                  <ItemCount n={o.count} />
                </span>
                <span className="nz-total-fill" />
                <Money halalas={o.totalH} className="nz-item-price" />
              </div>
              {o.returnedH ? (
                <div style={{ marginBlockStart: 3 }}>
                  <NetOfReturns order={o} />
                </div>
              ) : null}
              <div style={{ display: 'flex', gap: 6, marginBlockStart: 7, flexWrap: 'wrap' }}>
                <Pill tone="mute">{methodLabel(o.payment.method, t)}</Pill>
                {orderStatusPill(o, t)}
                {syncPill(o, t)}
              </div>
              <SyncProblem order={o} />
            </button>
          );
        })}

        {ordersState !== 'loading' && shown.length === 0 && ordersState !== 'error' && (
          <div className="nz-empty">
            <p style={{ fontWeight: 600, color: 'var(--nz-text-2)' }}>{t.noOrders}</p>
            <p>{orders.length ? t.noMatch : t.noOrdersHint}</p>
            <button
              className="nz-btn nz-btn-ghost nz-btn-sm"
              style={{ width: 'auto', marginBlockStart: 9 }}
              onClick={() => {
                if (orders.length) {
                  setF(NO_FILTERS);
                  setQ('');
                } else onNewOrder();
              }}
            >
              {orders.length ? t.clearFilters : t.newOrder}
            </button>
          </div>
        )}
      </PullRefresh>

      {filtering && (
        <Sheet title={t.filter} onClose={() => setFiltering(false)}>
          <FilterGroup
            label={t.date}
            value={f.date}
            onChange={(v) => setF({ ...f, date: v })}
            options={DATES.map((d) => [d, d === 'all' ? t.all : t[d]])}
          />
          <FilterGroup
            label={t.paymentMethod}
            value={f.method}
            onChange={(v) => setF({ ...f, method: v })}
            options={(['all', 'cash', 'card', 'credit', 'bank', 'mixed'] as const).map((m) => [m, filterLabel(m)])}
          />
          <FilterGroup
            label={t.status}
            value={f.status}
            onChange={(v) => setF({ ...f, status: v })}
            options={[['all', t.all], ['synced', t.synced], ['pending', t.pending], ['failed', t.failed]]}
          />

          <div className="nz-halves" style={{ marginBlockStart: 14 }}>
            <button className="nz-btn nz-btn-ghost" onClick={() => setF(NO_FILTERS)}>
              {t.clearFilters}
            </button>
            <button className="nz-btn" onClick={() => setFiltering(false)}>
              {t.showResults} <span className="nz-amt">({shown.length})</span>
            </button>
          </div>
        </Sheet>
      )}

      {open &&
        (() => {
          const s = stamp(open.at);
          return (
            <Sheet title={<OrderTitle order={open} />} onClose={() => setOpen(null)}>
              {!open.id && (
                <p style={{ marginBlockEnd: 9, color: 'var(--nz-warning)', fontWeight: 600 }}>{t.provisionalLong}</p>
              )}
              {/* Taken offline: the time shown is when the customer paid; the
                  invoice is dated when the server issued it, on sync. */}
              {open.issuedAt && (
                <p style={{ marginBlockEnd: 9, color: 'var(--nz-text-2)' }}>
                  {t.takenOffline} <span className="nz-amt">{clock(open.at)}</span> · {t.invoiceIssued}{' '}
                  <span className="nz-amt">{clock(open.issuedAt)}</span>
                </p>
              )}
              {/* A table, not a list: name, quantity, unit cost, line total. */}
              <div style={{ display: 'flex', gap: 9, paddingBlockEnd: 5, borderBlockEnd: '1px solid var(--nz-line)', color: 'var(--nz-text-3)' }}>
                <span style={{ flex: 1 }}>{t.item}</span>
                <span style={{ width: 34, textAlign: 'end' }}>{t.qty}</span>
                <span style={{ width: 70, textAlign: 'end' }}>{t.unitCost}</span>
                <span style={{ width: 78, textAlign: 'end' }}>{t.total}</span>
              </div>

              <div style={{ maxHeight: '28vh', overflowY: 'auto' }}>
                {loadingLines && open.lines.length === 0 && (
                  <p style={{ paddingBlock: 9, color: 'var(--nz-text-3)' }}>{t.loading}</p>
                )}
                {open.lines.map((l) => (
                  <div key={l.id} style={{ display: 'flex', gap: 9, paddingBlock: 6, borderBlockEnd: '1px dotted var(--nz-line)' }}>
                    <span style={{ flex: 1, fontWeight: 700 }}>
                      {lang === 'ar' ? l.ar : l.en}
                      {l.returnedQty ? (
                        <span style={{ display: 'block', fontWeight: 500, color: 'var(--nz-warning)' }}>
                          {t.returnedQty}: <span className="nz-amt">{l.returnedQty}</span>
                        </span>
                      ) : null}
                    </span>
                    <span className="nz-amt" style={{ width: 34, textAlign: 'end' }}>{l.qty}</span>
                    <span style={{ width: 70, textAlign: 'end' }}>
                      <Money halalas={l.priceH} />
                    </span>
                    <span style={{ width: 78, textAlign: 'end', fontWeight: 600 }}>
                      <Money halalas={l.priceH * l.qty} />
                    </span>
                  </div>
                ))}
              </div>

              <div className="nz-totals" style={{ marginBlockStart: 11 }}>
                <div className="nz-total-row">
                  <span>{t.subtotal}</span>
                  <span className="nz-total-fill" />
                  <Money halalas={open.subtotalH} />
                </div>
                {open.discountH > 0 && (
                  <div className="nz-total-row">
                    <span>{t.discount}</span>
                    <span className="nz-total-fill" />
                    <Money halalas={-open.discountH} />
                  </div>
                )}
                <div className="nz-total-row">
                  <span>{t.vat}</span>
                  <span className="nz-total-fill" />
                  <Money halalas={open.vatH} />
                </div>
                <div className="nz-total-row nz-total-grand">
                  <span>{t.total}</span>
                  <span className="nz-total-fill" />
                  <Money halalas={open.totalH} />
                </div>
                {open.returnedH ? (
                  <>
                    <div className="nz-total-row" style={{ color: 'var(--nz-warning)' }}>
                      <span style={{ color: 'inherit' }}>{t.returnedAmount}</span>
                      <span className="nz-total-fill" />
                      <Money halalas={-open.returnedH} />
                    </div>
                    <div className="nz-total-row nz-total-grand">
                      <span>{t.net}</span>
                      <span className="nz-total-fill" />
                      <Money halalas={Math.max(0, open.totalH - open.returnedH)} />
                    </div>
                  </>
                ) : null}
              </div>

              <div style={{ display: 'flex', gap: 6, marginBlockStart: 11, flexWrap: 'wrap' }}>
                {orderStatusPill(open, t)}
                <Pill tone="mute">{methodLabel(open.payment.method, t)}</Pill>
                {syncPill(open, t)}
              </div>
              <SyncProblem order={open} />

              <p style={{ marginBlockStart: 9, color: 'var(--nz-text-2)' }}>
                <span className="nz-amt" style={{ fontWeight: 700, color: 'var(--nz-text)' }}>{s.time}</span>
                {' · '}
                {s.day}
                <span style={{ color: 'var(--nz-text-3)' }}>
                  {' · '}
                  {s.ago}
                </span>
                {open.cashierName && <span>{` · ${open.cashierName}`}</span>}
              </p>

              {printed != null && (
                <p style={{ marginBlockStart: 7, color: printed.ok ? 'var(--nz-success)' : printed.cancelled ? 'var(--nz-text-2)' : 'var(--nz-danger)' }}>
                  {printed.ok ? `✓ ${t.printed}` : printed.cancelled ? t.printCancelled : printed.message || t.printFailed}
                </p>
              )}

              <div className="nz-halves" style={{ marginBlockStart: 13 }}>
                <button className="nz-btn nz-btn-ghost" onClick={() => setOpen(null)}>
                  {t.back}
                </button>
                {/* Without an invoice yet it prints the provisional receipt;
                    after sync, the tax invoice. */}
                <button className="nz-btn" onClick={() => void print(open)} disabled={printing}>
                  {printing
                    ? t.printing
                    : printed?.ok === false && !printed.cancelled
                      ? t.retryPrint
                      : open.id
                        ? t.printReceipt
                        : t.provisional}
                </button>
              </div>
            </Sheet>
          );
        })()}
    </>
  );
}

function FilterGroup<K extends string>({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: K;
  onChange: (value: K) => void;
  options: [K, string][];
}) {
  return (
    <div style={{ marginBlockEnd: 13 }}>
      <p className="nz-label">{label}</p>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        {options.map(([k, l]) => (
          <button key={k} onClick={() => onChange(k)} className={`nz-chip ${value === k ? 'nz-on' : ''}`}>
            {l}
          </button>
        ))}
      </div>
    </div>
  );
}
