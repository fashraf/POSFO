import { useMemo, useState } from 'react';
import { useDevice } from '../state/store';
import type { DeviceItem } from '../state/service';
import { Money, Status } from '../components/ui';
import { countOf } from '../strings';

/**
 * Pick items.
 *
 * Only that. The figures live on the button and the breakdown lives on the
 * review screen — a cashier building an order needs the running total, not a
 * VAT line.
 */
export default function NewOrder({ onReview }: { onReview: () => void }) {
  const { t, lang, lines, add, setQty, totals, items, categories, catalogState, reloadCatalog } = useDevice();
  const [cat, setCat] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [notice, setNotice] = useState('');

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return items.filter((i) => {
      if (cat && i.cat !== cat) return false;
      if (!needle) return true;
      return (
        i.ar.toLowerCase().includes(needle) ||
        i.en.toLowerCase().includes(needle) ||
        i.barcode === q.trim() ||
        i.sku?.toLowerCase() === needle
      );
    });
  }, [items, cat, q]);

  const qtyOf = (id: string) => lines.find((l) => l.id === id)?.qty ?? 0;

  /* Out of stock is said, briefly, rather than the tap silently doing nothing. */
  const tryAdd = (item: DeviceItem) => {
    if (add(item) === 'out_of_stock') {
      setNotice(t.outOfStock);
      window.setTimeout(() => setNotice(''), 2500);
    }
  };
  const trySet = (id: string, qty: number) => {
    if (setQty(id, qty) === 'out_of_stock') {
      setNotice(t.outOfStock);
      window.setTimeout(() => setNotice(''), 2500);
    }
  };

  /* A scanner ends with Enter: an exact barcode or SKU adds the item and
     clears the field, so scanning ten items is ten scans and nothing else. */
  const onSearchKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    const term = q.trim();
    const exact = items.find((i) => i.barcode === term || i.sku === term);
    const target = exact ?? (shown.length === 1 ? shown[0] : null);
    if (target) {
      tryAdd(target);
      setQ('');
    }
  };

  return (
    <>
      <header className="nz-head">
        <span className="nz-head-title">{t.newOrder}</span>
        <Status />
      </header>

      {/* Search and categories share one row, half each — vertical space here
          belongs to the items. */}
      <div style={{ padding: '9px 12px', background: 'var(--nz-surface)', borderBlockEnd: '1px solid var(--nz-line)' }}>
        <div className="nz-split">
          <input
            className="nz-input"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={onSearchKey}
            placeholder={t.searchItems}
            aria-label={t.searchItems}
            style={{ minHeight: 42 }}
          />

          <div style={{ display: 'flex', gap: 6, overflowX: 'auto', scrollbarWidth: 'none' }}>
            {categories.map((c) => (
              <button
                key={c.id}
                /* Tapping the active one clears it. A filter you cannot switch
                   off is a filter people reload the app to escape. */
                onClick={() => setCat(cat === c.id ? null : c.id)}
                className={`nz-chip ${cat === c.id ? 'nz-on' : ''}`}
                style={{ minHeight: 42 }}
              >
                {lang === 'ar' ? c.ar : c.en}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="nz-body">
        {catalogState === 'loading' && items.length === 0 && (
          <p style={{ padding: 32, textAlign: 'center', color: 'var(--nz-text-3)' }}>{t.loading}</p>
        )}

        {catalogState === 'error' && (
          <div className="nz-empty">
            <p style={{ fontWeight: 600, color: 'var(--nz-text-2)' }}>{t.loadFailed}</p>
            <button className="nz-btn nz-btn-ghost nz-btn-sm" style={{ width: 'auto' }} onClick={() => void reloadCatalog()}>
              {t.retry}
            </button>
          </div>
        )}

        <div className="nz-grid">
          {shown.map((item) => {
            const qty = qtyOf(item.id);
            return (
              <div
                key={item.id}
                className={`nz-item ${qty ? 'nz-picked' : ''}`}
                onClick={() => !qty && tryAdd(item)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => e.key === 'Enter' && !qty && tryAdd(item)}
              >
                <div className="nz-item-head">
                  <span className="nz-item-name">{lang === 'ar' ? item.ar : item.en}</span>

                  {/* Minus and quantity in the top corner, so an item can be
                      taken back off without leaving this screen. */}
                  {qty > 0 ? (
                    <span className="nz-step-mini" onClick={(e) => e.stopPropagation()}>
                      <button onClick={() => trySet(item.id, qty - 1)} aria-label={t.remove}>
                        −
                      </button>
                      <span className="nz-step-n nz-amt">{qty}</span>
                      <button onClick={() => trySet(item.id, qty + 1)} aria-label={t.add}>
                        +
                      </button>
                    </span>
                  ) : (
                    <span className="nz-step-mini" onClick={(e) => e.stopPropagation()}>
                      <button
                        onClick={() => tryAdd(item)}
                        aria-label={t.add}
                        style={{ borderColor: 'var(--nz-primary)', color: 'var(--nz-primary)' }}
                      >
                        +
                      </button>
                    </span>
                  )}
                </div>

                <Money halalas={item.priceH} className="nz-item-price" />
              </div>
            );
          })}
        </div>

        {catalogState === 'ready' && shown.length === 0 && (
          <p style={{ padding: 32, textAlign: 'center', color: 'var(--nz-text-3)' }}>
            {lang === 'ar' ? 'لا توجد نتائج' : 'Nothing matches'}
          </p>
        )}
      </div>

      {notice && (
        <p className="nz-err" role="alert" style={{ margin: '0 12px 6px' }}>
          {notice}
        </p>
      )}

      {/* The button is the summary: what is in the order and what it costs. */}
      <div className="nz-foot">
        <button className="nz-btn nz-btn-order" disabled={totals.count === 0} onClick={onReview}>
          <span>{t.order}</span>
          <span className="nz-sub" style={{ unicodeBidi: 'isolate', whiteSpace: 'nowrap' }}>
            ({countOf(totals.count, 'item', lang)})
          </span>
          <span className="nz-total-fill" style={{ opacity: 0.3 }} />
          <Money halalas={totals.totalH} />
        </button>
      </div>
    </>
  );
}
