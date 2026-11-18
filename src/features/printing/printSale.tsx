import { billTemplateService, companyService, printService } from '@/services';
import { currentDataVersion } from '@/services/dataVersion';
import { nativeDrawsLayouts } from '@/lib/nativeApp';
import type { BillTemplate, CompanyProfile } from '@/types/company';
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
 * The company profile and bill templates a print needs, kept between prints.
 *
 * Fetching both before every receipt cost a weak handheld seconds per print.
 * Dropped when this page saves either (the 'company' / 'bills' version moves),
 * after a few minutes so another device's edit is picked up, and on any
 * failure so a bad answer is not kept.
 */
const SETUP_MS = 5 * 60_000;
let setup: {
  at: number;
  version: number;
  company: Promise<CompanyProfile>;
  templates: Map<string, Promise<BillTemplate>>;
} | null = null;

function printSetup() {
  const version = currentDataVersion('company', 'bills');
  if (!setup || setup.version !== version || Date.now() - setup.at > SETUP_MS) {
    setup = { at: Date.now(), version, company: forget(companyService.get()), templates: new Map() };
  }
  return setup;
}

function forget<T>(promise: Promise<T>): Promise<T> {
  return promise.catch((error: unknown) => {
    setup = null;
    throw error;
  });
}

function templateFor(audience: 'customer' | 'group', groupId?: string): Promise<BillTemplate> {
  const { templates } = printSetup();
  const key = `${audience}:${groupId ?? ''}`;
  let template = templates.get(key);
  if (!template) {
    template = forget(billTemplateService.resolveFor(audience, groupId));
    templates.set(key, template);
  }
  return template;
}

/**
 * Load what the customer receipt needs ahead of the first sale, so the first
 * print is as quick as the rest. Never throws; a failure is retried at print.
 */
export function warmPrintSetup(): void {
  void printSetup().company.catch(() => undefined);
  void templateFor('customer').catch(() => undefined);
  void nativeDrawsLayouts();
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
    printSetup().company,
    templateFor(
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
      zatcaQr={sale.zatcaQr}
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
