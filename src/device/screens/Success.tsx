import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useDevice } from '../state/store';
import { deviceService, type DeviceOrder } from '../state/service';
import { Money, Pill } from '../components/ui';

/**
 * The order is done. Confirm it, print it, start the next one.
 *
 * Printing is kept apart from the sale: the money is already taken by the time
 * this screen appears, so a printer failure offers a retry and never implies
 * the order is in doubt.
 */
export default function Success({
  order,
  onNewOrder,
  onViewOrder,
}: {
  order: DeviceOrder;
  onNewOrder: () => void;
  onViewOrder: () => void;
}) {
  const { t, lang, autoPrint } = useDevice();
  const [printing, setPrinting] = useState(false);
  const [printed, setPrinted] = useState(false);
  const [printError, setPrintError] = useState('');
  const tried = useRef(false);

  const print = async () => {
    setPrinting(true);
    setPrintError('');
    const result = await deviceService.print(order);
    if (result.ok) setPrinted(true);
    else setPrintError(result.message || t.printFailed);
    setPrinting(false);
  };

  /* Printed once automatically when the setting is on, and only once the
     server has the sale — the receipt carries its invoice number. The ref
     stops a re-render from sending a second copy to the roll. */
  useEffect(() => {
    if (autoPrint && order.synced && !tried.current) {
      tried.current = true;
      void print();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per order
  }, [autoPrint, order.synced]);

  const when = new Date(order.at).toLocaleString(lang === 'ar' ? 'ar-SA-u-ca-gregory-nu-latn' : 'en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  const rows: [string, ReactNode][] = [
    [t.items, <span className="nz-amt">{order.count}</span>],
    [t.subtotal, <Money halalas={order.subtotalH} />],
    ...(order.discountH > 0 ? ([[t.discount, <Money halalas={-order.discountH} />]] as [string, ReactNode][]) : []),
    [t.vat, <Money halalas={order.vatH} />],
    [t.total, <Money halalas={order.totalH} />],
    [t.paymentMethod, t[order.payment.method]],
    ...(order.payment.cardH ? ([[t.cardAmount, <Money halalas={order.payment.cardH} />]] as [string, ReactNode][]) : []),
    ...(order.payment.cashH ? ([[t.cashReceived, <Money halalas={order.payment.cashH} />]] as [string, ReactNode][]) : []),
    ...(order.payment.changeH ? ([[t.changeDue, <Money halalas={order.payment.changeH} />]] as [string, ReactNode][]) : []),
  ];

  return (
    <div className="nz-body" style={{ padding: 20, display: 'flex', flexDirection: 'column' }}>
      <div style={{ textAlign: 'center', marginBlockEnd: 18 }}>
        {/* Drawn rather than printed. A static tick reads as a label; one that
            draws itself reads as something that just happened. */}
        <svg className="nz-tick" viewBox="0 0 60 60" role="img" aria-label={t.orderSuccessful} style={{ margin: '0 auto 9px', display: 'block' }}>
          <circle cx="30" cy="30" r="26.5" />
          <path d="M18 31 L26.5 39.5 L43 22" />
        </svg>
        <p style={{ fontSize: 'var(--nz-size-xl)', fontWeight: 800 }}>{t.orderSuccessful}</p>
        <p style={{ fontWeight: 700, marginBlockStart: 5 }}>
          {t.orderNumber} <span className="nz-amt">#{order.id ?? order.localId.slice(0, 8)}</span>
        </p>
        <p style={{ color: 'var(--nz-text-2)' }}>{when}</p>

        {/* Paid and synced are different facts. An order can be fully paid and
            still waiting to reach the server. */}
        <div style={{ display: 'flex', gap: 7, justifyContent: 'center', marginBlockStart: 9 }}>
          <Pill tone="ok">{t.paid}</Pill>
          <Pill tone={order.synced ? 'ok' : 'warn'}>{order.synced ? t.synced : t.pending}</Pill>
        </div>
      </div>

      <div className="nz-card" style={{ padding: 14, marginBlockEnd: 16 }}>
        {rows.map(([label, value], i) => (
          <div
            key={label}
            className="nz-total-row"
            style={{ paddingBlock: 5, borderBlockEnd: i < rows.length - 1 ? '1px dotted var(--nz-line)' : 0 }}
          >
            <span style={{ color: 'var(--nz-text-2)' }}>{label}</span>
            <span className="nz-total-fill" />
            <span style={{ fontWeight: 600 }}>{value}</span>
          </div>
        ))}
      </div>

      {printError && (
        <p className="nz-err" role="alert" style={{ marginBlockEnd: 9 }}>
          {printError}
        </p>
      )}

      <div style={{ display: 'flex', flexDirection: 'column', gap: 9, marginBlockStart: 'auto' }}>
        <button className="nz-btn nz-btn-ghost" onClick={() => void print()} disabled={printing || !order.synced}>
          {printing ? t.printing : printError ? t.retryPrint : printed ? `✓ ${t.printed}` : t.printReceipt}
        </button>
        <button className="nz-btn nz-btn-ghost" onClick={onViewOrder}>
          {t.viewOrder}
        </button>
        {/* The primary action, because the next customer is already waiting. */}
        <button className="nz-btn nz-btn-order" onClick={onNewOrder}>
          {t.newOrderAgain}
        </button>
      </div>
    </div>
  );
}
