import type { PaperSize } from '@/types/company';

/**
 * A provisional receipt, for an order the server does not have yet (QA N21).
 *
 * The handheld can sell offline, but only the server issues invoices: the
 * invoice number, the sequence ZATCA expects and the QR code all come from
 * it. A receipt printed before that is therefore not a tax invoice and must
 * not look like one — no invoice number (the local reference is shown as a
 * reference, in a different shape), no QR code, and a line saying so in both
 * languages. Once the order syncs, printing it again gives the real invoice.
 *
 * Drawn here rather than through the Bill Builder template: the template and
 * the company profile come from the server, which is exactly what is missing.
 * The last ones seen are remembered (see printSale.tsx) for the header.
 */

export const PROVISIONAL_TITLE = {
  ar: 'إيصال مؤقت — ستصدر الفاتورة الضريبية عند المزامنة',
  en: 'Provisional receipt — the tax invoice is issued on sync',
};

const LAST_PRINT_KEY = 'nz-receipt-last';

/** The paper and business name of the last real receipt, for offline ones. */
export interface LastPrint {
  paperSize: PaperSize;
  nameAr: string;
  nameEn: string;
  vatNumber: string;
}

export function rememberLastPrint(value: LastPrint): void {
  try {
    localStorage.setItem(LAST_PRINT_KEY, JSON.stringify(value));
  } catch {
    /* The provisional receipt falls back to the branch name. */
  }
}

export function lastPrint(): LastPrint | null {
  try {
    const raw = localStorage.getItem(LAST_PRINT_KEY);
    return raw ? (JSON.parse(raw) as LastPrint) : null;
  } catch {
    return null;
  }
}

/**
 * The local reference, in a shape no invoice number has: "P · 4F3A-91C2".
 * The local id is a UUID (or sal-<time>-<random> where the WebView has no
 * crypto.randomUUID); its last eight characters identify it well enough to
 * find it on the phone or in the manager's queue.
 */
export function provisionalRef(localId: string): string {
  const tail = localId.replace(/[^a-zA-Z0-9]/g, '').slice(-8).toUpperCase();
  return `P · ${tail.slice(0, 4)}-${tail.slice(4)}`;
}

export interface ProvisionalLine {
  key: string;
  nameAr: string;
  nameEn: string;
  quantity: number;
  unitH: number;
}

const fmt = (h: number) =>
  (Math.round(h) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function ProvisionalReceipt({
  businessName,
  branchName,
  vatNumber,
  localId,
  dateText,
  cashierName,
  lines,
  totals,
  payments,
}: {
  businessName: string;
  branchName: string;
  vatNumber: string;
  localId: string;
  dateText: string;
  cashierName: string;
  lines: ProvisionalLine[];
  totals: { subtotalH: number; discountH: number; taxH: number; totalH: number };
  payments: { labelAr: string; labelEn: string; amountH: number }[];
}) {
  const row = { display: 'flex', justifyContent: 'space-between', gap: '2mm' } as const;
  const rule = { borderTop: '1px dashed #000', margin: '2mm 0' } as const;

  return (
    <div dir="rtl" style={{ fontFamily: 'sans-serif', fontSize: 11, color: '#000', padding: '2mm 0', lineHeight: 1.35 }}>
      <div style={{ textAlign: 'center' }}>
        {businessName && <p style={{ fontWeight: 700, fontSize: 13, margin: 0 }}>{businessName}</p>}
        {branchName && <p style={{ margin: 0 }}>{branchName}</p>}
        {vatNumber && <p style={{ margin: 0 }}>VAT {vatNumber}</p>}
      </div>

      <div style={{ border: '1.5px solid #000', padding: '1.5mm', margin: '2mm 0', textAlign: 'center', fontWeight: 700 }}>
        <p style={{ margin: 0 }}>{PROVISIONAL_TITLE.ar}</p>
        <p dir="ltr" style={{ margin: 0, fontSize: 10 }}>{PROVISIONAL_TITLE.en}</p>
      </div>

      <div style={row}>
        <span>مرجع مؤقت / Ref</span>
        <span dir="ltr">{provisionalRef(localId)}</span>
      </div>
      <div style={row}>
        <span>التاريخ / Date</span>
        <span dir="ltr">{dateText}</span>
      </div>
      {cashierName && (
        <div style={row}>
          <span>الكاشير / Cashier</span>
          <span>{cashierName}</span>
        </div>
      )}

      <div style={rule} />
      {lines.map((line) => (
        <div key={line.key} style={{ marginBottom: '1mm' }}>
          <div style={{ fontWeight: 600 }}>{line.nameAr || line.nameEn}</div>
          <div style={row}>
            <span dir="ltr">
              {line.quantity} × {fmt(line.unitH)}
            </span>
            <span dir="ltr">{fmt(line.unitH * line.quantity)}</span>
          </div>
        </div>
      ))}
      <div style={rule} />

      <div style={row}>
        <span>المجموع قبل الضريبة / Subtotal</span>
        <span dir="ltr">{fmt(totals.subtotalH)}</span>
      </div>
      {totals.discountH > 0 && (
        <div style={row}>
          <span>الخصم / Discount</span>
          <span dir="ltr">-{fmt(totals.discountH)}</span>
        </div>
      )}
      <div style={row}>
        <span>ضريبة القيمة المضافة / VAT</span>
        <span dir="ltr">{fmt(totals.taxH)}</span>
      </div>
      <div style={{ ...row, fontWeight: 700, fontSize: 13 }}>
        <span>الإجمالي / Total</span>
        <span dir="ltr">{fmt(totals.totalH)}</span>
      </div>

      <div style={rule} />
      {payments.map((p) => (
        <div key={p.labelEn} style={row}>
          <span>
            {p.labelAr} / {p.labelEn}
          </span>
          <span dir="ltr">{fmt(p.amountH)}</span>
        </div>
      ))}

      <p style={{ textAlign: 'center', marginTop: '3mm', fontSize: 10 }}>
        هذا الإيصال ليس فاتورة ضريبية. This receipt is not a tax invoice.
      </p>
    </div>
  );
}
