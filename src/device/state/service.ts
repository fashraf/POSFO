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
import {
  catalogService,
  categoryService,
  discountService,
  HttpError,
  newSaleKey,
  salesService,
  type ResolvedDiscount,
} from '@/services';
import { isProduct, type CatalogItem, type CatalogItemKind } from '@/types/catalog';
import { resolveAutomatic, type DiscountableLine } from '@/types/discounts';
import { computeTotals, type Sale, type SaleLine, type SalePayment } from '@/types/sales';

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
}

export type PayMethod = 'cash' | 'card' | 'both';

export interface DevicePayment {
  method: PayMethod;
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

export interface DeviceOrder extends DeviceTotals {
  /** On the device, before the server has it; also the idempotency key. */
  localId: string;
  /** The invoice number, once the server has the sale. */
  id: string | null;
  saleId: string | null;
  at: string;
  /** Empty on list rows until opened — the list carries headers only. */
  lines: DeviceLine[];
  payment: DevicePayment;
  status: 'paid' | 'voided' | 'returned';
  synced: boolean;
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
  ) {
    super(message);
  }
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

function methodOf(payments: SalePayment[], fallback: Sale['paymentMethod']): PayMethod {
  const kinds = new Set(payments.map((p) => p.method));
  if (kinds.has('card') && kinds.has('cash')) return 'both';
  if (kinds.has('card') || fallback === 'card') return 'card';
  if (fallback === 'mixed') return 'both';
  return 'cash';
}

/** A server sale as the handheld shows it. */
export function fromSale(sale: Sale, localId?: string): DeviceOrder {
  const cardH = sale.payments.filter((p) => p.method === 'card').reduce((n, p) => n + p.amountH, 0);
  const cashH = sale.payments.filter((p) => p.method === 'cash').reduce((n, p) => n + p.amountH, 0);
  return {
    localId: localId ?? sale.id,
    id: sale.invoiceNumber,
    saleId: sale.id,
    at: sale.soldAt,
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
    status: sale.status === 'voided' ? 'voided' : sale.status === 'returned' ? 'returned' : 'paid',
    synced: true,
    cashierName: sale.cashierName,
    discountId: null,
    discountGrossH: 0,
  };
}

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
   * rather than taking the money twice.
   */
  async placeOrder(
    order: DeviceOrder,
    context: { branchId: string | null; cashierName: string },
  ): Promise<DeviceOrder> {
    const payments: SalePayment[] = [];
    if (order.payment.cardH > 0) payments.push({ method: 'card', amountH: order.payment.cardH });
    const cashTakenH = order.totalH - order.payment.cardH;
    if (cashTakenH > 0) payments.push({ method: 'cash', amountH: cashTakenH });

    try {
      const sale = await salesService.commit({
        idempotencyKey: order.localId,
        lines: toSaleLines(order.lines),
        payments: payments.length > 0 ? payments : [{ method: 'cash', amountH: order.totalH }],
        customerId: null,
        servedByUserId: null,
        discountH: order.discountGrossH,
        discountId: order.discountId,
        tenderedH: order.payment.method === 'card' ? null : order.payment.cashH,
        approvedByUserId: null,
        approverPassword: null,
        orderType: null,
        cashierName: context.cashierName,
        branchId: context.branchId,
      });
      return fromSale(sale, order.localId);
    } catch (error) {
      if (isNetworkFailure(error)) throw error;
      const code = error instanceof HttpError ? error.code : 'refused';
      throw new OrderRefused(code, error instanceof Error ? error.message : String(error));
    }
  },

  /** This branch's recent sales, newest first (headers; lines load on open). */
  async orders(branchId: string | null): Promise<DeviceOrder[]> {
    const page = await salesService.list({ branchId, page: 1, pageSize: 50 });
    return page.items.map((sale) => fromSale(sale));
  },

  async order(saleId: string, localId?: string): Promise<DeviceOrder> {
    return fromSale(await salesService.get(saleId), localId);
  },

  /** Today at a glance (the last 24 hours, as the web dashboard counts it). */
  todaySummary(branchId: string | null) {
    return salesService.todaySummary(branchId);
  },

  /**
   * Print the customer receipt. False rather than throwing when it could not
   * print, so the screen offers a retry without implying the sale failed —
   * the order is already saved by now.
   */
  async print(order: DeviceOrder): Promise<{ ok: boolean; message?: string }> {
    try {
      if (!order.saleId) throw new Error('This order has not reached the server yet. Sync, then print.');
      const sale = await salesService.get(order.saleId);
      await printSaleReceipt(sale, order.payment.changeH);
      return { ok: true };
    } catch (error) {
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
