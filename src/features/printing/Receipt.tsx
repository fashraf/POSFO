import { QrCode } from 'lucide-react';
import { cn } from '@/lib/cn';
import { useTranslation } from '@/i18n';
import { PAPER_WIDTHS } from '@/types/company';
import type { BillTemplate, CompanyProfile } from '@/types/company';
import { VAT_RATE } from '@/types/sales';
import type { PaymentMethod } from '@/types/sales';
import { SIMPLIFIED_TAX_INVOICE_TITLE, withTaxInvoiceFields } from '@/types/printing';
import { ZatcaQr } from './ZatcaQr';

export interface ReceiptLine {
  key: string;
  nameAr: string;
  nameEn: string;
  sku?: string;
  barcode?: string;
  /** A preparation note ("no onions"), printed under the name on a ticket. */
  note?: string;
  quantity: number;
  /** VAT-inclusive unit price, in halalas. */
  unitH: number;
  /** What the line comes to after its own discount, in halalas. */
  lineTotalH: number;
}

/** The figures on the stored basis: subtotal − discount + VAT = total. */
export interface ReceiptTotals {
  subtotalH: number;
  /** Invoice discount, VAT exclusive. */
  discountH: number;
  taxH: number;
  totalH: number;
}

export interface ReceiptPayment {
  method: PaymentMethod;
  amountH: number;
}

export interface ReceiptProps {
  template: BillTemplate;
  company: CompanyProfile;
  /** A group ticket (kitchen, bar, packing) is not an invoice: no tax title, no totals. */
  kind: 'customer_receipt' | 'group_ticket';
  /** The group's name on a ticket; ignored on a customer receipt. */
  titleAr?: string;
  titleEn?: string;
  invoiceNumber: string;
  /** Already formatted for the paper. */
  dateText: string;
  cashierName?: string;
  lines: ReceiptLine[];
  totals?: ReceiptTotals;
  payments?: ReceiptPayment[];
  changeH?: number;
  /** The sale's ZATCA QR payload (base64 TLV), from the server. */
  zatcaQr?: string | null;
  /**
   * `preview` draws the paper on screen with its shadow; `print` is the bare
   * receipt, full width of the paper it lands on.
   */
  variant?: 'preview' | 'print';
  className?: string;
}

const ALIGN: Record<BillTemplate['headerAlignment'], string> = {
  start: 'text-start items-start',
  center: 'text-center items-center',
  end: 'text-end items-end',
};

const LOGO_SIZE = { sm: 'h-16 w-16', md: 'h-16 w-16', lg: 'h-16 w-16' } as const;

/**
 * A receipt, drawn from a bill template.
 *
 * One component for both the template builder's preview and the paper that
 * actually prints, so what a merchant designs is exactly what comes out of the
 * printer. Monospace and at the true paper width, because the question that
 * matters is whether the shop name fits on 58mm — which a nicely typeset web
 * page would hide.
 */
export function Receipt({
  template: stored,
  company,
  kind,
  titleAr,
  titleEn,
  invoiceNumber,
  dateText,
  cashierName,
  lines,
  totals,
  payments,
  changeH,
  zatcaQr,
  variant = 'preview',
  className,
}: ReceiptProps) {
  const { t } = useTranslation();

  /* What prints, not just what is stored: a customer receipt always carries
     the tax-invoice fields, whatever an older saved template says. */
  const template = withTaxInvoiceFields(stored);
  const isTaxInvoice = kind === 'customer_receipt';

  const showAr = template.language === 'ar' || template.language === 'both';
  const showEn = template.language === 'en' || template.language === 'both';

  /* The receipt follows the template's own language setting, not the app's. */
  const direction = template.language === 'en' ? 'ltr' : 'rtl';

  const money = (halalas: number) => (halalas / 100).toFixed(2);

  const columns = [
    template.showItemName,
    template.showQuantity,
    template.showUnitPrice,
    template.showLineTotal,
  ].filter(Boolean).length;

  const paper = (
    <div
      dir={direction}
      style={{
        width: variant === 'print' ? '100%' : PAPER_WIDTHS[template.paperSize],
        /* Paper stays paper-coloured in dark mode — a receipt is printed on
           white stock whatever theme the app is wearing — but the surround
           dims, so it does not glare. */
        ['--paper' as string]: variant === 'print' ? '#fff' : 'rgb(252 252 250)',
        ['--paper-ink' as string]: variant === 'print' ? '#000' : 'rgb(24 24 27)',
      }}
      className={cn(
        'bg-[--paper] font-mono text-[13px] leading-relaxed text-[--paper-ink]',
        variant === 'print' ? 'p-0' : 'rounded-sm p-5 shadow-lg ring-1 ring-ink-300',
      )}
    >
      {/* Header */}
      <header className={cn('flex flex-col gap-1', ALIGN[template.headerAlignment])}>
        {template.showLogo && (company.logoUrl || variant === 'preview') && (
          <div
            aria-hidden
            className={cn(
              'flex items-center justify-center rounded',
              variant === 'preview' && 'bg-black/5',
              LOGO_SIZE[template.logoSize],
            )}
          >
            {company.logoUrl ? (
              <img src={company.logoUrl} alt="" className="h-full w-full object-contain" />
            ) : (
              <span className="text-[10px] opacity-50">LOGO</span>
            )}
          </div>
        )}

        {template.showCompanyName && (
          <div className="w-full">
            {showAr && <p className="text-[17px] font-bold">{company.nameAr}</p>}
            {showEn && <p className="text-[17px] font-bold">{company.nameEn}</p>}
          </div>
        )}

        {template.showDescription && company.description && (
          <p className="w-full text-[12px] opacity-70">{company.description}</p>
        )}

        {template.showAddress && (
          <p className="w-full text-[11px] opacity-60">
            {[company.address.street, company.address.district, company.address.city]
              .filter(Boolean)
              .join(' · ')}
          </p>
        )}

        <div className="w-full space-y-0.5 pt-1 text-[12px]">
          {template.showVatNumber && company.vatNumber && (
            <p>
              {t('bill.preview.vat')}: <span className="numeric">{company.vatNumber}</span>
            </p>
          )}
          {template.showCrNumber && company.crNumber && (
            <p>
              {t('bill.preview.cr')}: <span className="numeric">{company.crNumber}</span>
            </p>
          )}
        </div>
      </header>

      <hr className="my-2 border-0 border-t border-dashed border-current opacity-30" />

      {/* The document's title. A customer receipt is a simplified tax invoice
          (ZATCA) and must say so, Arabic first on a bilingual bill. A group
          ticket carries its group's name instead, and never the tax title. */}
      <div className="mb-1 text-center font-bold">
        {isTaxInvoice ? (
          <>
            {showAr && <p className="text-[14px]">{SIMPLIFIED_TAX_INVOICE_TITLE.ar}</p>}
            {showEn && <p className="text-[13px]">{SIMPLIFIED_TAX_INVOICE_TITLE.en}</p>}
          </>
        ) : (
          <>
            {showAr && titleAr && <p className="text-[14px]">{titleAr}</p>}
            {showEn && titleEn && <p className="text-[13px]">{titleEn}</p>}
          </>
        )}
      </div>

      {/* Invoice meta */}
      <div className="flex justify-between gap-2 text-[12px] opacity-70">
        <span className="numeric">{invoiceNumber}</span>
        <span className="numeric">{dateText}</span>
      </div>
      {cashierName && (
        <p className="text-[12px] opacity-70">
          {t('bill.preview.cashier')}: {cashierName}
        </p>
      )}

      <hr className="my-2 border-0 border-t border-dashed border-current opacity-30" />

      {/* Lines */}
      <table className="w-full">
        <thead>
          <tr className="border-b border-dashed border-current text-[11px] uppercase opacity-60">
            {template.showItemName && <th className="py-0.5 text-start">{t('bill.preview.item')}</th>}
            {template.showQuantity && <th className="py-0.5 text-end">{t('bill.preview.qty')}</th>}
            {template.showUnitPrice && <th className="py-0.5 text-end">{t('bill.preview.price')}</th>}
            {template.showLineTotal && <th className="py-0.5 text-end">{t('bill.preview.total')}</th>}
          </tr>
        </thead>
        <tbody>
          {lines.map((line) => (
            <tr key={line.key} className="align-top">
              {template.showItemName && (
                <td className="py-0.5 pe-1">
                  <span className="block">{direction === 'rtl' && showAr ? line.nameAr : line.nameEn}</span>
                  {template.showSku && line.sku && (
                    <span className="numeric block text-[10px] opacity-50">{line.sku}</span>
                  )}
                  {template.showBarcode && line.barcode && (
                    <span className="numeric block text-[10px] opacity-50">{line.barcode}</span>
                  )}
                  {line.note && <span className="block text-[12px] font-bold">» {line.note}</span>}
                </td>
              )}
              {template.showQuantity && <td className="numeric py-0.5 text-end">{line.quantity}</td>}
              {template.showUnitPrice && <td className="numeric py-0.5 text-end">{money(line.unitH)}</td>}
              {template.showLineTotal && (
                <td className="numeric py-0.5 text-end">{money(line.lineTotalH)}</td>
              )}
            </tr>
          ))}
          {columns === 0 && (
            <tr>
              <td className="py-2 text-center text-[11px] opacity-50">{t('bill.noColumns')}</td>
            </tr>
          )}
        </tbody>
      </table>

      {/* Totals — a customer receipt only. A kitchen ticket that shows money
          is a ticket the kitchen has to read around. */}
      {isTaxInvoice && totals && (
        <>
          <hr className="my-2 border-0 border-t border-dashed border-current opacity-30" />
          <dl className="space-y-0.5 text-[12px]">
            {template.showSubtotal && (
              <div className="flex justify-between">
                <dt>{t('bill.preview.subtotal')}</dt>
                <dd className="numeric">{money(totals.subtotalH)}</dd>
              </div>
            )}
            {template.showDiscount && totals.discountH > 0 && (
              <div className="flex justify-between">
                <dt>{t('bill.preview.discount')}</dt>
                <dd className="numeric">-{money(totals.discountH)}</dd>
              </div>
            )}
            {template.showVat && (
              <div className="flex justify-between">
                <dt>
                  {t('bill.preview.vatLine')} {Math.round(VAT_RATE * 100)}%
                </dt>
                <dd className="numeric">{money(totals.taxH)}</dd>
              </div>
            )}
            {template.showGrandTotal && (
              <div className="mt-1 flex justify-between border-t border-current pt-1.5 text-[16px] font-bold">
                <dt>{t('bill.preview.grandTotal')}</dt>
                <dd className="numeric">{money(totals.totalH)}</dd>
              </div>
            )}
          </dl>
        </>
      )}

      {/* How it was paid, and the change handed back. */}
      {isTaxInvoice && payments && payments.length > 0 && (
        <dl className="mt-2 space-y-0.5 text-[12px]">
          {payments.map((payment, index) => (
            <div key={`${payment.method}-${index}`} className="flex justify-between">
              <dt>
                {t('bill.preview.paid')} · {t(`pos.payment.${payment.method}`)}
              </dt>
              <dd className="numeric">{money(payment.amountH)}</dd>
            </div>
          ))}
          {changeH != null && changeH > 0 && (
            <div className="flex justify-between">
              <dt>{t('bill.preview.change')}</dt>
              <dd className="numeric">{money(changeH)}</dd>
            </div>
          )}
        </dl>
      )}

      {/* Footer */}
      {(template.footerAr || template.footerEn) && (
        <>
          <hr className="my-2 border-0 border-t border-dashed border-current opacity-30" />
          <div className="space-y-0.5 text-center text-[12px]">
            {showAr && template.footerAr && <p>{template.footerAr}</p>}
            {showEn && template.footerEn && <p>{template.footerEn}</p>}
          </div>
        </>
      )}

      {/* ZATCA QR. The payload is the server's (sales.Sale.ZatcaQrPayload,
          migration 022); the template builder's preview, which has no sale,
          shows a placeholder. A made-up payload is never printed: a fake QR
          on a customer's receipt would be worse than none. */}
      {template.showZatcaQr && isTaxInvoice && zatcaQr && (
        <div className="mt-3 flex justify-center">
          <ZatcaQr payload={zatcaQr} />
        </div>
      )}
      {template.showZatcaQr && isTaxInvoice && !zatcaQr && variant === 'preview' && (
        <div className="mt-3 flex flex-col items-center gap-1">
          <div className="flex h-24 w-24 items-center justify-center rounded-sm bg-black/5">
            <QrCode className="h-16 w-16 opacity-60" />
          </div>
          <p className="text-center text-[10px] leading-tight opacity-50">{t('bill.qrNote')}</p>
        </div>
      )}
    </div>
  );

  return variant === 'print' ? paper : <div className={cn('flex justify-center', className)}>{paper}</div>;
}
