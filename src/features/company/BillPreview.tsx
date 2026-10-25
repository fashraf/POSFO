import type { BillTemplate, CompanyProfile } from '@/types/company';
import { computeTotals, type SaleLine } from '@/types/sales';
import { Receipt } from '@/features/printing/Receipt';

/** A representative basket, so the preview shows a real-looking receipt. */
const SAMPLE_LINES = [
  { nameEn: 'Coca Cola 330ml', nameAr: 'كوكا كولا ٣٣٠ مل', sku: 'DRK-COLA-330', qty: 2, unitH: 300 },
  { nameEn: 'Haircut', nameAr: 'قص شعر', sku: 'SRV-CUT', qty: 1, unitH: 4000 },
  { nameEn: 'Shampoo 400ml', nameAr: 'شامبو ٤٠٠ مل', sku: 'PC-SHMP-400', qty: 1, unitH: 2800 },
];

const SAMPLE_DISCOUNT_H = 500;

export interface BillPreviewProps {
  template: BillTemplate;
  company: CompanyProfile;
  className?: string;
  /** `print` draws the bare receipt, for the template's print preview. */
  variant?: 'preview' | 'print';
}

/**
 * A live receipt for the template builder: the same Receipt the till prints,
 * drawn with a sample basket.
 */
export function BillPreview({ template, company, className, variant = 'preview' }: BillPreviewProps) {
  /* The till's basis (computeTotals): subtotal and discount both VAT
     exclusive, subtotal − discount + VAT = total. */
  const totals = computeTotals(
    SAMPLE_LINES.map((line, index) => ({
      id: `sample-${index}`,
      itemId: line.sku,
      nameAr: line.nameAr,
      nameEn: line.nameEn,
      unitPriceH: line.unitH,
      quantity: line.qty,
      discountH: 0,
    })) as unknown as SaleLine[],
    template.showDiscount ? SAMPLE_DISCOUNT_H : 0,
  );

  return (
    <Receipt
      variant={variant}
      className={className}
      template={template}
      company={company}
      kind={template.audience === 'customer' ? 'customer_receipt' : 'group_ticket'}
      invoiceNumber="INV-1042"
      dateText="27/08/2026 14:22"
      lines={SAMPLE_LINES.map((line) => ({
        key: line.sku,
        nameAr: line.nameAr,
        nameEn: line.nameEn,
        sku: line.sku,
        barcode: '6281000000011',
        quantity: line.qty,
        unitH: line.unitH,
        lineTotalH: line.unitH * line.qty,
      }))}
      totals={{
        subtotalH: totals.subtotalH,
        discountH: totals.discountExH,
        taxH: totals.taxH,
        totalH: totals.totalH,
      }}
    />
  );
}
