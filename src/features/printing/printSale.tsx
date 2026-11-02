import { billTemplateService, companyService, printService } from '@/services';
import type { Sale } from '@/types/sales';
import { SIMPLIFIED_TAX_INVOICE_TITLE, type PrintDocument } from '@/types/printing';
import { Receipt } from './Receipt';
import { rememberLastPrint } from './ProvisionalReceipt';

/** dd/MM/yyyy HH:mm, the receipt's own format whatever the screen language. */
function receiptDate(iso: string): string {
  const soldAt = new Date(iso);
  return Number.isNaN(soldAt.getTime())
    ? ''
    : soldAt
        .toLocaleString('en-GB', {
          day: '2-digit', month: '2-digit', year: 'numeric',
          hour: '2-digit', minute: '2-digit', hour12: false,
        })
        .replace(',', '');
}

/**
 * Print one document of a sale — the customer bill, or one print group's
 * ticket — drawn with the template it resolves to.
 *
 * Shared by the web till and the handheld (src/device), so a receipt is the
 * same whichever screen took the order. printService decides where it goes:
 * the browser, the phone's print dialog, or a SUNMI's built-in printer.
 */
export async function printSaleDocument(document: PrintDocument, sale: Sale, changeH = 0): Promise<void> {
  const [company, template] = await Promise.all([
    companyService.get(),
    billTemplateService.resolveFor(
      document.kind === 'customer_receipt' ? 'customer' : 'group',
      document.groupId ?? undefined,
    ),
  ]);

  /* Remembered for the provisional receipt, which is printed when the server
     (and so this template and profile) cannot be reached. */
  if (document.kind === 'customer_receipt') {
    rememberLastPrint({
      paperSize: template.paperSize,
      nameAr: company.nameAr,
      nameEn: company.nameEn,
      vatNumber: company.vatNumber,
    });
  }

  await printService.print(
    <Receipt
      variant="print"
      template={template}
      company={company}
      kind={document.kind}
      titleAr={document.titleAr}
      titleEn={document.titleEn}
      invoiceNumber={sale.invoiceNumber}
      dateText={receiptDate(sale.soldAt)}
      cashierName={sale.cashierName}
      lines={document.lines.map((line) => ({
        key: line.id,
        nameAr: line.nameAr,
        nameEn: line.nameEn,
        quantity: line.quantity,
        unitH: line.unitPriceH,
        lineTotalH: line.unitPriceH * line.quantity - line.discountH,
      }))}
      totals={{
        subtotalH: sale.subtotalH,
        discountH: sale.discountH,
        taxH: sale.taxH,
        totalH: sale.totalH,
      }}
      payments={sale.payments}
      changeH={changeH}
    />,
    { paperSize: template.paperSize },
  );
}

/** The customer bill for a whole sale. */
export function printSaleReceipt(sale: Sale, changeH = 0): Promise<void> {
  return printSaleDocument(
    {
      id: 'customer',
      kind: 'customer_receipt',
      groupId: null,
      titleAr: SIMPLIFIED_TAX_INVOICE_TITLE.ar,
      titleEn: SIMPLIFIED_TAX_INVOICE_TITLE.en,
      lines: sale.lines,
    },
    sale,
    changeH,
  );
}
