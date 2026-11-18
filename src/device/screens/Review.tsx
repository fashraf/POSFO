import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useDevice } from '../state/store';
import { deviceService, OrderRefused, type DeviceOrder, type PayMethod } from '../state/service';
import { Money, Sheet, Stepper } from '../components/ui';

const METHODS: PayMethod[] = ['cash', 'card', 'both'];

/** Quantities, the breakdown, and payment. */
/**
 * A typed amount in halalas: digits with up to two decimals ("12", "12.5",
 * ".50"). Arabic-Indic digits and the Arabic decimal mark are accepted, as the
 * on-screen keyboard may give them. Blank is 0; anything else is null.
 */
export function parseAmountH(input: string): number | null {
  const text = String(input)
    .trim()
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/\u066B/g, '.');
  if (text === '') return 0;
  if (!/^(\d+(\.\d{0,2})?|\.\d{1,2})$/.test(text)) return null;
  return Math.round(parseFloat(text) * 100);
}

export default function Review({ onBack, onPlaced }: { onBack: () => void; onPlaced: (order: DeviceOrder) => void }) {
  const {
    t, lang, lines, setQty, clear, totals, discount, placeOrder, confirmPayment, reloadCatalog,
    branchId, canOpenDrawer, online, drawerLastClosed, noteDrawer, openDrawer: openBranchDrawer,
  } = useDevice();

  const [method, setMethod] = useState<PayMethod>('cash');
  const [cashIn, setCashIn] = useState('');
  const [cardIn, setCardIn] = useState('');
  const [asking, setAsking] = useState<'clear' | 'confirm' | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  /* The stepper's + at the stock limit says why nothing happened, as the
     item grid does (QA N22). */
  const changeQty = (id: string, qty: number) => {
    if (setQty(id, qty) === 'out_of_stock') {
      setNotice(t.outOfStock);
      window.setTimeout(() => setNotice(''), 2500);
    }
  };

  /*
   * The cash drawer. The server refuses a cash sale while the branch's drawer
   * is closed (422 drawer_closed — QA N10). Checked when this screen opens so
   * the cashier hears it before taking the money, not after; a manager or
   * owner (pos.open_drawer) can open it from here. Card needs no drawer.
   * Null: not known (offline, or the check is not allowed) — nothing is said.
   */
  const [drawerOpen, setDrawerOpen] = useState<boolean | null>(null);
  const [openingDrawer, setOpeningDrawer] = useState(false);
  const [openingCash, setOpeningCash] = useState('');
  const [drawerBusy, setDrawerBusy] = useState(false);
  const [drawerError, setDrawerError] = useState('');
  const [drawerNote, setDrawerNote] = useState('');
  useEffect(() => {
    if (!online) return;
    let live = true;
    void deviceService.drawerOpen(branchId).then((open) => {
      if (!live) return;
      setDrawerOpen(open);
      if (open != null) noteDrawer(open);
    });
    return () => {
      live = false;
    };
  }, [branchId, online, noteDrawer]);
  const drawerBlocksCash = drawerOpen === false && method !== 'card';

  const openDrawer = async () => {
    if (!branchId) return;
    setDrawerBusy(true);
    setDrawerError('');
    try {
      /* Through the store, so cash orders waiting for the drawer go now too. */
      await openBranchDrawer(toH(openingCash));
      setDrawerOpen(true);
      setOpeningDrawer(false);
      setOpeningCash('');
      setError('');
      setDrawerNote(t.drawerOpened);
    } catch (err) {
      setDrawerError(err instanceof Error && err.message ? err.message : t.placeFailed);
    } finally {
      setDrawerBusy(false);
    }
  };

  /* Parsed only when read. The field holds a plain string while typing —
     reformatting mid-entry is what makes amount inputs unusable. */
  /* Blank is zero (nothing entered yet); anything that is not a plain amount
     is refused rather than read as the digits in it ("1.5abc" is not 1.50). */
  const toH = (s: string) => parseAmountH(s) ?? 0;
  const badAmount = (s: string) => parseAmountH(s) === null;
  const cashBad = method !== 'card' && badAmount(cashIn);
  const cardBad = method === 'both' && badAmount(cardIn);
  const openingBad = badAmount(openingCash);

  const pay = useMemo(() => {
    if (method === 'card') return { card: totals.totalH, cash: 0, sum: totals.totalH, cashNeeded: 0 };
    if (method === 'cash') {
      const c = toH(cashIn);
      return { card: 0, cash: c, sum: c, cashNeeded: totals.totalH };
    }

    /* Split: the card amount is entered, and the cash side is whatever is left
       — showing both as free inputs invites two numbers that do not add up. */
    const card = Math.min(toH(cardIn), totals.totalH);
    const cash = toH(cashIn);
    return { card, cash, sum: card + cash, cashNeeded: Math.max(0, totals.totalH - card) };
  }, [method, cashIn, cardIn, totals.totalH]);

  /* A card is charged exactly what it is entered as, so more than the total
     cannot be quietly capped: the cashier would charge the card the larger
     amount. Refused here, and by the server (52031). */
  const cardOver = method === 'both' && toH(cardIn) > totals.totalH;

  const shortH = Math.max(0, totals.totalH - pay.sum);
  const changeH = Math.max(0, pay.sum - totals.totalH);
  const canPlace = totals.count > 0 && shortH === 0 && !cardOver && !cashBad && !cardBad && !busy;

  const place = async () => {
    setBusy(true);
    setError('');
    try {
      onPlaced(await placeOrder({ method, cardH: pay.card, cashH: pay.cash, changeH }));
    } catch (err) {
      /* Refused by the server, so nothing was taken. The prices on this till
         were stale: reload them and let the cashier see the new total before
         charging. Anything else is said as the server said it. */
      if (err instanceof OrderRefused && err.code === 'price_mismatch') {
        await reloadCatalog();
        setError(t.pricesUpdated);
      } else if (err instanceof OrderRefused && err.code.startsWith('discount')) {
        setError(t.discountRemoved);
      } else if (err instanceof OrderRefused && err.code === 'drawer_closed') {
        /* Nothing was taken. The drawer banner below says what to do. */
        setDrawerOpen(false);
        noteDrawer(false);
        setDrawerNote('');
      } else {
        setError(err instanceof Error && err.message ? `${t.placeFailed}: ${err.message}` : t.placeFailed);
      }
    } finally {
      setBusy(false);
      setAsking(null);
    }
  };

  return (
    <>
      <header className="nz-head">
        <button onClick={onBack} className="nz-btn nz-btn-ghost nz-btn-sm" style={{ width: 'auto', minHeight: 36 }}>
          {lang === 'ar' ? '→' : '←'} {t.back}
        </button>
        <span className="nz-head-title" style={{ marginInlineStart: 4 }}>{t.reviewOrder}</span>
        {totals.count > 0 && (
          <button
            onClick={() => setAsking('clear')}
            className="nz-btn nz-btn-ghost nz-btn-sm"
            style={{ width: 'auto', minHeight: 34, marginInlineStart: 'auto', color: 'var(--nz-danger)' }}
          >
            {t.clearOrder}
          </button>
        )}
      </header>

      <div className="nz-body">
        {lines.map((l) => (
          <div key={l.id} className="nz-row nz-sep">
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 9 }}>
              <span style={{ fontWeight: 700 }}>{lang === 'ar' ? l.ar : l.en}</span>
              <span className="nz-total-fill" />
              <Money halalas={l.priceH * l.qty} className="nz-item-price" />
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 9, marginBlockStart: 7 }}>
              <Stepper qty={l.qty} onChange={(n) => changeQty(l.id, n)} max={l.stock} />
              <span style={{ color: 'var(--nz-text-3)' }}>
                <Money halalas={l.priceH} /> {lang === 'ar' ? 'للوحدة' : 'each'}
              </span>
            </div>
          </div>
        ))}

        {lines.length === 0 && (
          <div className="nz-empty">
            <p style={{ fontWeight: 600, color: 'var(--nz-text-2)' }}>{t.emptyOrder}</p>
            <p>{t.emptyOrderHint}</p>
          </div>
        )}

        {lines.length > 0 && (
          <>
            {/* The breakdown lives here rather than on the order page: three
                figures across, read once before paying. */}
            <div className="nz-row" style={{ borderBlockStart: '1px solid var(--nz-line)' }}>
              {discount && totals.discountH > 0 && (
                <div className="nz-total-row" style={{ marginBlockEnd: 9, color: 'var(--nz-success)' }}>
                  <span style={{ color: 'inherit' }}>
                    {t.discount} · {lang === 'ar' ? discount.name.ar : discount.name.en}
                  </span>
                  <span className="nz-total-fill" />
                  <Money halalas={-totals.discountH} />
                </div>
              )}
              <div className="nz-thirds">
                <Figure label={t.subtotal} value={<Money halalas={totals.subtotalH - totals.discountH} />} />
                <Figure label={t.vat} value={<Money halalas={totals.vatH} />} />
                <Figure label={t.total} value={<Money halalas={totals.totalH} />} strong />
              </div>
            </div>

            <div className="nz-row" style={{ borderBlockStart: '1px solid var(--nz-line)' }}>
              <p className="nz-label">{t.paymentMethod}</p>
              <div className="nz-thirds">
                {METHODS.map((m) => (
                  <button key={m} onClick={() => setMethod(m)} className={`nz-btn nz-btn-sm ${method === m ? '' : 'nz-btn-ghost'}`}>
                    {t[m]}
                  </button>
                ))}
              </div>

              <div style={{ marginBlockStart: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
                {method === 'both' && (
                  <>
                    {/* Both columns are label-over-box, so the editable amount
                        and the amount it leaves to collect line up. */}
                    <div className="nz-halves">
                      <div>
                        <label className="nz-label" htmlFor="nz-card">{t.cardAmount}</label>
                        <input
                          id="nz-card"
                          className="nz-input nz-amt"
                          value={cardIn}
                          onChange={(e) => setCardIn(e.target.value)}
                          inputMode="decimal"
                          dir="ltr"
                          placeholder="0.00"
                          aria-invalid={cardOver || cardBad || undefined}
                          aria-describedby={cardOver || cardBad ? 'nz-card-err' : undefined}
                          style={cardOver || cardBad ? { borderColor: 'var(--nz-danger)' } : undefined}
                        />
                      </div>
                      <div>
                        <p className="nz-label">{t.cashDue}</p>
                        <p className="nz-input nz-readout nz-amt">
                          <Money halalas={pay.cashNeeded} />
                        </p>
                      </div>
                    </div>

                    {(cardOver || cardBad) && (
                      <p id="nz-card-err" className="nz-err" role="alert">
                        {cardBad ? t.amountInvalid : t.cardOverTotal}
                      </p>
                    )}

                    <div>
                      <label className="nz-label" htmlFor="nz-cash">{t.cashReceived}</label>
                      <input
                        id="nz-cash"
                        className="nz-input nz-amt"
                        value={cashIn}
                        onChange={(e) => setCashIn(e.target.value)}
                        inputMode="decimal"
                        dir="ltr"
                        placeholder="0.00"
                        aria-invalid={cashBad || undefined}
                        aria-describedby={cashBad ? 'nz-cash-err' : undefined}
                        style={cashBad ? { borderColor: 'var(--nz-danger)' } : undefined}
                      />
                      {cashBad && (
                        <p id="nz-cash-err" className="nz-err" role="alert">
                          {t.amountInvalid}
                        </p>
                      )}
                    </div>
                  </>
                )}

                {method === 'cash' && (
                  <div>
                    <label className="nz-label" htmlFor="nz-cash2">{t.cashReceived}</label>
                    <input
                      id="nz-cash2"
                      className="nz-input nz-amt"
                      value={cashIn}
                      onChange={(e) => setCashIn(e.target.value)}
                      inputMode="decimal"
                      dir="ltr"
                      placeholder="0.00"
                      aria-invalid={cashBad || undefined}
                      aria-describedby={cashBad ? 'nz-cash2-err' : undefined}
                      style={cashBad ? { borderColor: 'var(--nz-danger)' } : undefined}
                    />
                    {cashBad && (
                      <p id="nz-cash2-err" className="nz-err" role="alert">
                        {t.amountInvalid}
                      </p>
                    )}
                  </div>
                )}

                {/* Change beside the total. Green once the order is covered —
                    the cashier's cue that they can hand it over. */}
                {method !== 'card' && !cashBad && !cardBad && (
                  <div className="nz-halves">
                    <Figure
                      label={shortH ? t.shortBy : t.changeDue}
                      value={<Money halalas={shortH || changeH} />}
                      tone={shortH ? 'bad' : changeH || pay.sum ? 'ok' : undefined}
                    />
                    <Figure label={t.total} value={<Money halalas={totals.totalH} />} tone={shortH ? undefined : 'ok'} strong />
                  </div>
                )}
              </div>
            </div>
          </>
        )}
      </div>

      {notice && (
        <p className="nz-err" role="alert" style={{ margin: '0 12px 6px' }}>
          {notice}
        </p>
      )}

      {/* Drawer closed and paying cash: the reason, and the way out. */}
      {drawerBlocksCash && (
        <div style={{ margin: '0 12px 6px' }}>
          <p className="nz-err" role="alert">
            {canOpenDrawer ? t.drawerClosedCan : t.drawerClosedAsk}
          </p>
          {canOpenDrawer && (
            <button
              className="nz-btn nz-btn-ghost nz-btn-sm"
              style={{ width: 'auto', marginBlockStart: 6 }}
              onClick={() => setOpeningDrawer(true)}
            >
              {t.openDrawer}
            </button>
          )}
        </div>
      )}
      {/* Offline, with the drawer closed when last seen: the cash order is
          taken and kept, and said up front that it waits for the drawer. */}
      {!online && drawerLastClosed && method !== 'card' && (
        <p role="status" style={{ margin: '0 12px 6px', color: 'var(--nz-warning)', fontWeight: 600 }}>
          {t.drawerOfflineWarn}
        </p>
      )}
      {drawerNote && !drawerBlocksCash && (
        <p role="status" style={{ margin: '0 12px 6px', color: 'var(--nz-success)' }}>
          {drawerNote}
        </p>
      )}

      {error && (
        <p className="nz-err" role="alert" style={{ margin: '0 12px 6px' }}>
          {error}
        </p>
      )}

      <div className="nz-foot">
        <button
          className="nz-btn nz-btn-order"
          disabled={!canPlace}
          onClick={() => (confirmPayment ? setAsking('confirm') : void place())}
        >
          <span>{busy ? t.placing : t.placeOrder}</span>
          <span className="nz-total-fill" style={{ opacity: 0.3 }} />
          <Money halalas={totals.totalH} />
        </button>
      </div>

      {openingDrawer && (
        <Sheet title={t.openDrawer} onClose={() => setOpeningDrawer(false)}>
          <label className="nz-label" htmlFor="nz-opening">{t.openingCash}</label>
          <input
            id="nz-opening"
            className="nz-input nz-amt"
            value={openingCash}
            onChange={(e) => setOpeningCash(e.target.value)}
            inputMode="decimal"
            dir="ltr"
            placeholder="0.00"
            autoFocus
            aria-invalid={openingBad || undefined}
            style={openingBad ? { borderColor: 'var(--nz-danger)' } : undefined}
          />
          {openingBad && (
            <p className="nz-err" role="alert">
              {t.amountInvalid}
            </p>
          )}
          {drawerError && (
            <p className="nz-err" role="alert">
              {drawerError}
            </p>
          )}
          <div className="nz-halves" style={{ marginBlockStart: 14 }}>
            <button className="nz-btn nz-btn-ghost" onClick={() => setOpeningDrawer(false)}>
              {t.cancel}
            </button>
            <button className="nz-btn" disabled={drawerBusy || !branchId || openingBad} onClick={() => void openDrawer()}>
              {drawerBusy ? t.opening : t.openDrawer}
            </button>
          </div>
        </Sheet>
      )}

      {asking === 'clear' && (
        <Sheet title={t.clearOrder} onClose={() => setAsking(null)}>
          <p style={{ color: 'var(--nz-text-2)', marginBlockEnd: 14 }}>{t.clearOrderAsk}</p>
          <div className="nz-halves">
            <button className="nz-btn nz-btn-ghost" onClick={() => setAsking(null)}>
              {t.cancel}
            </button>
            <button
              className="nz-btn nz-btn-danger"
              onClick={() => {
                clear();
                setAsking(null);
                onBack();
              }}
            >
              {t.clearOrderConfirm}
            </button>
          </div>
        </Sheet>
      )}

      {/* Everything that is about to happen, before it does. */}
      {asking === 'confirm' && (
        <Sheet title={t.confirmOrder} onClose={() => setAsking(null)}>
          <div style={{ maxHeight: '32vh', overflowY: 'auto', marginBlockEnd: 11 }}>
            {lines.map((l) => (
              <div key={l.id} className="nz-total-row" style={{ paddingBlock: 4 }}>
                <span style={{ fontWeight: 700 }}>{lang === 'ar' ? l.ar : l.en}</span>
                <span className="nz-amt" style={{ color: 'var(--nz-text-3)' }}>×{l.qty}</span>
                <span className="nz-total-fill" />
                <Money halalas={l.priceH * l.qty} />
              </div>
            ))}
          </div>

          <div className="nz-thirds" style={{ marginBlockEnd: 11 }}>
            <Figure label={t.subtotal} value={<Money halalas={totals.subtotalH - totals.discountH} />} />
            <Figure label={t.vat} value={<Money halalas={totals.vatH} />} />
            <Figure label={t.total} value={<Money halalas={totals.totalH} />} tone="ok" strong />
          </div>

          <div className="nz-totals" style={{ marginBlockEnd: 14 }}>
            {totals.discountH > 0 && (
              <div className="nz-total-row">
                <span>{t.discount}</span>
                <span className="nz-total-fill" />
                <Money halalas={-totals.discountH} />
              </div>
            )}
            <div className="nz-total-row">
              <span>{t.paymentMethod}</span>
              <span className="nz-total-fill" />
              <span style={{ fontWeight: 700 }}>{t[method]}</span>
            </div>
            {pay.card > 0 && (
              <div className="nz-total-row">
                <span>{t.cardAmount}</span>
                <span className="nz-total-fill" />
                <Money halalas={pay.card} />
              </div>
            )}
            {pay.cash > 0 && (
              <div className="nz-total-row">
                <span>{t.cashReceived}</span>
                <span className="nz-total-fill" />
                <Money halalas={pay.cash} />
              </div>
            )}
            {changeH > 0 && (
              <div className="nz-total-row" style={{ fontWeight: 700, color: 'var(--nz-success)' }}>
                <span style={{ color: 'inherit' }}>{t.changeDue}</span>
                <span className="nz-total-fill" />
                <Money halalas={changeH} />
              </div>
            )}
          </div>

          <div className="nz-halves">
            <button className="nz-btn nz-btn-ghost" onClick={() => setAsking(null)}>
              {t.back}
            </button>
            <button className="nz-btn" disabled={busy} onClick={() => void place()}>
              {busy ? t.placing : t.placeOrder}
            </button>
          </div>
        </Sheet>
      )}
    </>
  );
}

function Figure({ label, value, tone, strong }: { label: string; value: ReactNode; tone?: 'ok' | 'bad'; strong?: boolean }) {
  return (
    <div className={`nz-figure ${tone ? `nz-figure-${tone}` : ''}`}>
      <p>{label}</p>
      <p style={strong ? { fontSize: 'var(--nz-size-lg)' } : undefined}>{value}</p>
    </div>
  );
}
