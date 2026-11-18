/**
 * Everything the handheld screens talk to.
 *
 * The POS_Device design shipped this file as six mocks; these are the real
 * calls, through the same services the web till uses. The screens import only
 * these names, so they did not change when the API arrived.
 *
 * Money is halalas throughout. Catalog prices include VAT (as on the web till),
 * so the order's figures come from computeTotals — the same arithmetic the
 * server prices the sale with — never from adding 15% on top.
 */
import { callNative, isNativeApp, type NativeDeviceInfo } from '@/lib/nativeApp';
import { printSaleReceipt } from '@/features/printing/printSale';
import { lastPrint, ProvisionalReceipt } from '@/features/printing/ProvisionalReceipt';
import {
  catalogService,
  categoryService,
  discountService,
  HttpError,
  newSaleKey,
  printService,
  salesService,
  type ResolvedDiscount,
} from '@/services';
import { drawerApi, salesApi, type CommitSalePayload } from '@/services/api';
import { api } from '@/services/apiClient';
import { invalidate } from '@/services/dataVersion';
import { toSale } from '@/services/mappers/saleMappers';
import { PrintCancelledError } from '@/services/printService';
import { isProduct, type CatalogItem, type CatalogItemKind } from '@/types/catalog';
import { resolveAutomatic, type DiscountableLine } from '@/types/discounts';
import { computeTotals, type Sale, type SaleLine, type SalePayment, type SaleStatus } from '@/types/sales';

export interface DeviceItem {
  id: string;
  cat: string | null;
  ar: string;
  en: string;
  /** VAT-inclusive unit price. */
  priceH: number;
  kind: CatalogItemKind;
  /** Units on hand for a stock-tracked product; null when not tracked. */
  stock: number | null;
  barcode: string | null;
  sku: string | null;
}

export interface DeviceCategory {
  id: string;
  ar: string;
  en: string;
}

export interface DeviceLine extends DeviceItem {
  qty: number;
  /** Units given back on credit notes (server sales only; 0 otherwise). */
  returnedQty?: number;
}

/** What the handheld can take: cash, card, or the two together. */
export type PayMethod = 'cash' | 'card' | 'both';

/**
 * How an order was paid, as shown. Wider than PayMethod: the web till also
 * sells on credit («آجل»), by bank transfer, and split other ways — and those
 * sales appear in this list too. They were all shown as «نقدًا» (QA N18).
 * `both` is cash + card exactly; `mixed` any other split, or one the list row
 * only knows as "mixed".
 */
export type ShownMethod = PayMethod | 'credit' | 'bank' | 'mixed';

export interface DevicePayment {
  method: ShownMethod;
  cardH: number;
  cashH: number;
  changeH: number;
}

/** The order's figures, on the stored basis: subtotal − discount + VAT = total. */
export interface DeviceTotals {
  /** VAT exclusive, before the discount. */
  subtotalH: number;
  /** VAT exclusive. */
  discountH: number;
  vatH: number;
  totalH: number;
  count: number;
}

/** An order's own state, as the server has it. */
export type OrderStatus = 'paid' | 'voided' | 'returned' | 'partially_returned';

/**
 * Where an order is between this phone and the server.
 *
 * - `synced`: the server has it, with an invoice.
 * - `pending`: taken offline, waiting to be sent.
 * - `failed`: sent, and the server refused it (no stock, drawer closed…). Kept
 *   on the phone, never retried, and reported to the manager, who posts or
 *   refunds it from the web (QA N20).
 * - `refunded`: the manager refunded the customer instead of posting it.
 */
export type SyncState = 'synced' | 'pending' | 'failed' | 'refunded';

/** The manager's queue entry for a refused offline sale. */
export interface SyncIssue {
  /** Null until the report reached the server (it is retried until it does). */
  issueId: string | null;
  status: 'unreported' | 'open' | 'posted' | 'refunded';
  errorCode: string;
  /** The server's reason, in the language the till was in at the time. */
  errorMessage: string;
  occurredAt: string;
  /** The manager's note, on a refund. */
  note: string | null;
}

export interface DeviceOrder extends DeviceTotals {
  /** On the device, before the server has it; also the idempotency key. */
  localId: string;
  /** The invoice number, once the server has the sale. */
  id: string | null;
  saleId: string | null;
  at: string;
  /** Taken offline and sent later: when the server issued the invoice. */
  issuedAt?: string | null;
  /** Empty on list rows until opened — the list carries headers only. */
  lines: DeviceLine[];
  payment: DevicePayment;
  status: OrderStatus;
  /** True once the server has it; kept beside syncState for the screens' sake. */
  synced: boolean;
  syncState: SyncState;
  /**
   * What credit notes have refunded, VAT inclusive; null when not known (an
   * order with no returns, or the notes could not be read).
   */
  returnedH: number | null;
  /**
   * The exact sale request, built once when the order is taken and sent as-is
   * on every attempt — and in the report, if the server refuses it.
   */
  request?: CommitSalePayload;
  issue?: SyncIssue | null;
  /**
   * A cash order taken offline that the server refused only because the
   * branch's drawer is closed. Not a final refusal: it stays pending and is
   * sent once the drawer is open.
   */
  waitingForDrawer?: boolean;
  cashierName: string;
  /** The automatic discount applied, so a retry sends the same sale. */
  discountId: string | null;
  /** VAT-inclusive discount, as the server takes it. */
  discountGrossH: number;
}

export interface AppliedDiscount {
  id: string;
  name: { ar: string; en: string };
  /** VAT inclusive, as computeTotals and the commit take it. */
  amountH: number;
}

/** An order the server refused, with a reason the screen can act on. */
export class OrderRefused extends Error {
  constructor(
    public code: string,
    message: string,
    /** The HTTP status (422 for a business rule), 0 when not from the server. */
    public status = 0,
  ) {
    super(message);
  }
}

/**
 * A refusal that will not change on retry: the sale itself is wrong for the
 * server (no stock, drawer closed, an item no longer sold). Not an expired
 * session (401), a permission (403) that a fresh sign-in may restore, a
 * timeout (408) or rate limit (429) — those are retried like a network fault.
 */
export function isFinalRefusal(error: unknown): error is OrderRefused {
  return (
    error instanceof OrderRefused &&
    error.status >= 400 &&
    error.status < 500 &&
    ![401, 403, 408, 429].includes(error.status)
  );
}

/** The latest word on a refused offline sale (GET /api/sales/offline-issues/by-local). */
export interface IssueState {
  localId: string;
  issueId: string;
  status: 'open' | 'posted' | 'refunded';
  saleId: string | null;
  invoiceNumber: string | null;
  note: string | null;
}

function toItem(item: CatalogItem): DeviceItem {
  const product = isProduct(item) ? item : null;
  return {
    id: item.id,
    cat: item.categoryId,
    ar: item.nameAr,
    en: item.nameEn,
    priceH: item.priceH,
    kind: item.kind,
    stock: product && product.trackInventory ? product.stockQuantity : null,
    barcode: product?.barcode ?? null,
    sku: product?.sku ?? null,
  };
}

/** Cart lines in the shape the shared arithmetic and the commit expect. */
export function toSaleLines(lines: DeviceLine[]): SaleLine[] {
  return lines.map((line) => ({
    id: line.id,
    itemId: line.id,
    kind: line.kind,
    nameAr: line.ar,
    nameEn: line.en,
    quantity: line.qty,
    unitPriceH: line.priceH,
    unitCostH: 0,
    discountH: 0,
  }));
}

export function totalsOf(lines: DeviceLine[], discountGrossH = 0): DeviceTotals {
  const t = computeTotals(toSaleLines(lines), discountGrossH);
  return {
    subtotalH: t.subtotalH,
    discountH: t.discountExH,
    vatH: t.taxH,
    totalH: t.totalH,
    count: t.itemCount,
  };
}

function methodOf(payments: SalePayment[], fallback: Sale['paymentMethod']): ShownMethod {
  const kinds = new Set(payments.filter((p) => p.amountH > 0).map((p) => p.method));
  if (kinds.size === 1) return [...kinds][0];
  if (kinds.size === 2 && kinds.has('cash') && kinds.has('card')) return 'both';
  if (kinds.size > 1) return 'mixed';
  /* A list row: no payments, only the server's one word for them. */
  return fallback ?? 'cash';
}

function statusOf(status: SaleStatus): OrderStatus {
  if (status === 'voided') return 'voided';
  if (status === 'returned') return 'returned';
  if (status === 'partially_returned') return 'partially_returned';
  return 'paid';
}

/** A server sale as the handheld shows it. */
export function fromSale(sale: Sale, localId?: string): DeviceOrder {
  const cardH = sale.payments.filter((p) => p.method === 'card').reduce((n, p) => n + p.amountH, 0);
  const cashH = sale.payments.filter((p) => p.method === 'cash').reduce((n, p) => n + p.amountH, 0);
  return {
    localId: localId ?? sale.id,
    id: sale.invoiceNumber,
    saleId: sale.id,
    /* When the customer paid: for an order taken offline, the till's time,
       not the later moment the server issued the invoice. */
    at: sale.takenAt || sale.soldAt,
    issuedAt: sale.takenAt ? sale.soldAt : null,
    lines: (sale.lines ?? []).map((line) => ({
      id: line.itemId,
      cat: null,
      ar: line.nameAr,
      en: line.nameEn,
      priceH: line.unitPriceH,
      kind: line.kind,
      stock: null,
      barcode: null,
      sku: null,
      qty: line.quantity,
      returnedQty: 0,
    })),
    subtotalH: sale.subtotalH,
    discountH: sale.discountH,
    vatH: sale.taxH,
    totalH: sale.totalH,
    count: sale.itemCount || (sale.lines ?? []).reduce((n, l) => n + l.quantity, 0),
    payment: {
      method: methodOf(sale.payments, sale.paymentMethod),
      cardH,
      cashH: (sale.tenderedH ?? cashH) || cashH,
      changeH: sale.changeH ?? 0,
    },
    status: statusOf(sale.status),
    synced: true,
    syncState: 'synced',
    returnedH: null,
    cashierName: sale.cashierName,
    discountId: null,
    discountGrossH: 0,
  };
}

/** What the credit notes against a sale refunded, VAT inclusive; null if unreadable. */
async function refundedOf(saleId: string): Promise<number | null> {
  try {
    const notes = await salesApi.returns(saleId);
    return notes.reduce((n, note) => n + Number(note.totalH ?? 0), 0);
  } catch {
    return null;
  }
}

const hasReturns = (o: DeviceOrder) => o.status === 'returned' || o.status === 'partially_returned';

/**
 * The sale request for an order, exactly as POST /api/sales takes it — the
 * same mapping salesService.commit makes, kept here so the very body that was
 * sent can be stored on the order and reported if the server refuses it.
 */
export function buildRequest(order: DeviceOrder, branchId: string | null): CommitSalePayload {
  const payments: { method: string; amountH: number; reference: null }[] = [];
  if (order.payment.cardH > 0) payments.push({ method: 'card', amountH: order.payment.cardH, reference: null });
  const cashTakenH = order.totalH - order.payment.cardH;
  if (cashTakenH > 0) payments.push({ method: 'cash', amountH: cashTakenH, reference: null });

  return {
    idempotencyKey: order.localId,
    branchId: branchId ?? '',
    customerId: null,
    servedByUserId: null,
    discountId: order.discountId,
    discountH: order.discountGrossH,
    tenderedH: order.payment.method === 'card' ? null : order.payment.cashH,
    approvedByUserId: null,
    approverPassword: null,
    orderType: null,
    overrideReason: null,
    /* When the customer paid. The server keeps it only if the order reaches
       it late (taken offline); sent online, it is now anyway. */
    takenAt: order.at,
    lines: toSaleLines(order.lines).map((line) => ({
      itemId: line.itemId,
      quantity: line.quantity,
      unitPriceH: line.unitPriceH,
      lineDiscountH: 0,
      note: null,
    })),
    payments: payments.length > 0 ? payments : [{ method: 'cash', amountH: order.totalH, reference: null }],
  };
}

const PAY_LABEL: Record<string, { ar: string; en: string }> = {
  cash: { ar: 'نقدًا', en: 'Cash' },
  card: { ar: 'بطاقة', en: 'Card' },
};

/** No answer at all — offline, DNS, a dropped connection — rather than a refusal. */
export function isNetworkFailure(error: unknown): boolean {
  if (error instanceof HttpError) return error.status === 0 || error.status >= 502;
  return error instanceof TypeError;
}

export const deviceService = {
  async catalog(branchId: string | null): Promise<{ items: DeviceItem[]; categories: DeviceCategory[] }> {
    const [items, categories] = await Promise.all([
      catalogService.posItems(branchId),
      categoryService.list(),
    ]);
    const used = new Set(items.map((i) => i.categoryId));
    return {
      items: items.map(toItem),
      categories: categories
        .filter((c) => used.has(c.id))
        .sort((a, b) => a.sortOrder - b.sortOrder)
        .map((c) => ({ id: c.id, ar: c.nameAr, en: c.nameEn })),
    };
  },

  /**
   * The automatic discount this basket earns, as on the web till. One that
   * needs a manager's approval is left to the web till: a handheld has no
   * second person to approve it.
   */
  async discountFor(
    lines: DeviceLine[],
    context: { roleId: string | null; branchId: string | null },
  ): Promise<AppliedDiscount | null> {
    if (lines.length === 0) return null;
    const discountable: DiscountableLine[] = lines.map((line) => ({
      itemId: line.id,
      categoryId: line.cat,
      kind: line.kind,
      grossH: line.priceH * line.qty,
    }));
    const resolved: ResolvedDiscount[] = await discountService.resolveForCart({
      lines: discountable,
      basketTotalH: discountable.reduce((n, l) => n + l.grossH, 0),
      roleId: context.roleId,
      branchId: context.branchId,
    });
    const auto = resolveAutomatic(resolved);
    if (!auto || auto.eligibility.requiresApproval || auto.eligibility.amountH <= 0) return null;
    return {
      id: auto.discount.id,
      name: { ar: auto.discount.nameAr, en: auto.discount.nameEn },
      amountH: auto.eligibility.amountH,
    };
  },

  /**
   * Commit the sale. Idempotent on the order's localId, which is sent as the
   * idempotency key: a retry after a timeout returns the sale that landed
   * rather than taking the money twice. The body is the order's stored
   * request, so every attempt sends the same sale.
   */
  async placeOrder(order: DeviceOrder, context: { branchId: string | null; cashierName: string }): Promise<DeviceOrder> {
    const request = order.request ?? buildRequest(order, context.branchId);
    try {
      const result = await salesApi.commit(request);
      invalidate('sales');

      /* The sale is in. Reading it back is a nicety: if that read fails, the
         order is still synced — never reported as refused or sent again. */
      let detail: Awaited<ReturnType<typeof salesApi.get>>;
      try {
        detail = await salesApi.get(result.saleId);
      } catch {
        return {
          ...order,
          request,
          id: result.invoiceNumber,
          saleId: result.saleId,
          synced: true,
          syncState: 'synced',
          issue: order.issue ?? null,
        };
      }
      const header = detail.sale as Record<string, unknown>;
      const sale = toSale(
        {
          ...header,
          saleId: result.saleId,
          invoiceNumber: result.invoiceNumber,
          cashierName: (header.cashierName as string) || context.cashierName,
          tenderedH: request.tenderedH ?? null,
        },
        detail.lines,
        detail.payments,
      );
      return { ...fromSale(sale, order.localId), request };
    } catch (error) {
      if (isNetworkFailure(error)) throw error;
      const code = error instanceof HttpError ? error.code : 'refused';
      const status = error instanceof HttpError ? error.status : 0;
      throw new OrderRefused(code, error instanceof Error ? error.message : String(error), status);
    }
  },

  /**
   * Tell the server about an offline sale it refused, so a manager can post
   * or refund it (POST /api/sales/offline-issues; idempotent on localId).
   */
  async reportIssue(order: DeviceOrder, branchId: string | null): Promise<{ issueId: string; status: string }> {
    const issue = order.issue;
    return api.post<{ issueId: string; status: string }>('/api/sales/offline-issues', {
      localId: order.localId,
      branchId: order.request?.branchId || branchId,
      sale: order.request ?? buildRequest(order, branchId),
      errorCode: issue?.errorCode ?? 'refused',
      errorMessage: issue?.errorMessage ?? '',
      occurredAt: issue?.occurredAt ?? new Date().toISOString(),
    });
  },

  /** Where the manager has got to with these refused sales. */
  async issueStates(localIds: string[]): Promise<IssueState[]> {
    if (localIds.length === 0) return [];
    return api.get<IssueState[]>('/api/sales/offline-issues/by-local', { query: { ids: localIds.join(',') } });
  },

  /** True when the branch's cash drawer is open; null when it cannot be told. */
  /** Null when it cannot be known (offline). A cashier may ask too. */
  async drawerOpen(branchId: string | null): Promise<boolean | null> {
    try {
      return (await drawerApi.status(branchId)).open;
    } catch {
      /* A server without …/drawer/status: the manager's endpoint. */
      try {
        return (await drawerApi.current(branchId)) != null;
      } catch {
        return null;
      }
    }
  },

  async openDrawer(branchId: string, openingCashH: number): Promise<void> {
    await drawerApi.open(branchId, openingCashH);
  },

  /** This branch's recent sales, newest first (headers; lines load on open). */
  async orders(branchId: string | null): Promise<DeviceOrder[]> {
    const page = await salesService.list({ branchId, page: 1, pageSize: 50 });
    const rows = page.items.map((sale) => fromSale(sale));

    /* The list row says "partially returned" but not how much; the credit
       notes do. Few sales have any, so they are read for those rows only —
       the phone showed INV-1016 as paid in full (QA F01). */
    await Promise.all(
      rows.filter(hasReturns).map(async (row) => {
        row.returnedH = await refundedOf(row.saleId!);
      }),
    );
    return rows;
  },

  /** One sale with its lines, what was returned of each, and the refund. */
  async order(saleId: string, localId?: string): Promise<DeviceOrder> {
    const detail = await salesApi.get(saleId);
    const order = fromSale(toSale(detail.sale, detail.lines, detail.payments), localId);
    order.lines = order.lines.map((line, i) => ({ ...line, returnedQty: Number(detail.lines[i]?.returnedQty ?? 0) || 0 }));
    if (hasReturns(order)) order.returnedH = await refundedOf(saleId);
    return order;
  },

  /** Today at a glance (the last 24 hours, as the web dashboard counts it). */
  todaySummary(branchId: string | null) {
    return salesService.todaySummary(branchId);
  },

  /**
   * Print the customer receipt. Never throws: the order is already saved, so
   * the screen offers a retry without implying the sale failed.
   *
   * An order the server has is printed as its tax invoice. One it does not
   * have yet (taken offline, or refused) gets a provisional receipt that
   * says so, with no invoice number and no QR (QA N21).
   *
   * `cancelled` when the cashier closed the print dialog — said as such, not
   * as printed (QA N19).
   */
  async print(
    order: DeviceOrder,
    context: { branchName: string } = { branchName: '' },
  ): Promise<{ ok: boolean; cancelled?: boolean; message?: string }> {
    try {
      if (order.saleId) {
        const sale = await salesService.get(order.saleId);
        await printSaleReceipt(sale, order.payment.changeH);
      } else {
        await printProvisional(order, context.branchName);
      }
      return { ok: true };
    } catch (error) {
      if (error instanceof PrintCancelledError) return { ok: false, cancelled: true };
      return { ok: false, message: error instanceof Error ? error.message : undefined };
    }
  },

  /** The device and its printer, from the Android / iOS app. */
  async deviceInfo(): Promise<NativeDeviceInfo | null> {
    if (!isNativeApp()) return null;
    try {
      return await callNative<NativeDeviceInfo>({ type: 'deviceInfo' });
    } catch {
      return null;
    }
  },

  newLocalId(): string {
    return newSaleKey();
  },
};

/*──────────────────────────────────────────────────────────── money ──*/

/**
 * Halalas to a displayable string.
 *
 * Latin digits regardless of language — Arabic-Indic numerals on a till are a
 * reliable source of misread totals, and every bank statement the owner checks
 * this against uses Latin ones.
 */
export const money = (halalas: number) =>
  (Math.round(halalas) / 100).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

/** The provisional receipt for an order the server does not have yet. */
async function printProvisional(order: DeviceOrder, branchName: string): Promise<void> {
  const last = lastPrint();
  const payments: { labelAr: string; labelEn: string; amountH: number }[] = [];
  if (order.payment.cardH > 0) payments.push({ labelAr: PAY_LABEL.card.ar, labelEn: PAY_LABEL.card.en, amountH: order.payment.cardH });
  if (order.payment.method !== 'card') {
    payments.push({ labelAr: 'المستلم نقدًا', labelEn: 'Cash received', amountH: order.payment.cashH });
    if (order.payment.changeH > 0) payments.push({ labelAr: 'الباقي', labelEn: 'Change', amountH: order.payment.changeH });
  }
  const dateText = new Date(order.at)
    .toLocaleString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })
    .replace(',', '');

  await printService.print(
    <ProvisionalReceipt
      businessName={last ? last.nameAr || last.nameEn : ''}
      branchName={branchName}
      vatNumber={last?.vatNumber ?? ''}
      localId={order.localId}
      dateText={dateText}
      cashierName={order.cashierName}
      lines={order.lines.map((l) => ({ key: l.id, nameAr: l.ar, nameEn: l.en, quantity: l.qty, unitH: l.priceH }))}
      totals={{ subtotalH: order.subtotalH, discountH: order.discountH, taxH: order.vatH, totalH: order.totalH }}
      payments={payments}
    />,
    { paperSize: last?.paperSize === 'a4' ? '80mm' : (last?.paperSize ?? '80mm') },
  );
}
