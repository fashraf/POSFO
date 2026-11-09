import type { ReactNode } from 'react';
import type { PaperSize } from '@/types/company';
import { callNative, isNativeApp, LAYOUT_FAILED, nativeDrawsLayouts, pageCss, PRINT_CANCELLED } from '@/lib/nativeApp';
import { measurePrintLayout } from '@/lib/printLayout';
import { apiPrintGroupService } from './apiCatalogService';

/** Print groups, from the API (see apiCatalogService.ts). */
export const printGroupService = apiPrintGroupService;

/**
 * The cashier closed the phone's print dialog without printing.
 *
 * Thrown rather than returned so no caller can mistake it for printed — the
 * till used to say «تمت الطباعة» after a cancelled dialog (QA N19). Its
 * message is already a sentence in the page's language.
 */
export class PrintCancelledError extends Error {
  constructor() {
    super(
      typeof document !== 'undefined' && document.documentElement.lang === 'en'
        ? 'Printing was cancelled.'
        : 'أُلغيت الطباعة.',
    );
    this.name = 'PrintCancelledError';
  }
}

/** What the print host shows; null clears it. */
export interface PrintJob {
  content: ReactNode;
  paperSize: PaperSize;
}

type ShowJob = (job: PrintJob | null) => void;

let showJob: ShowJob | null = null;

/** Called by PrintHost when it mounts (and with null when it goes away). */
export function attachPrintHost(show: ShowJob | null): void {
  showJob = show;
}

/** Margins for each paper: none on a receipt roll, a normal page margin on A4. */
const PAGE_RULE: Record<PaperSize, string> = {
  '58mm': '@page { margin: 0; }',
  '80mm': '@page { margin: 0; }',
  a4: '@page { size: A4; margin: 12mm; }',
};

const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

/** Images (the logo) must have loaded, or the receipt prints without them. */
async function imagesReady(root: Element | null): Promise<void> {
  if (!root) return;
  const images = Array.from(root.querySelectorAll('img'));
  await Promise.all(
    images.map((image) =>
      image.complete ? Promise.resolve() : image.decode().catch(() => undefined),
    ),
  );
}

/**
 * Printing.
 *
 * Isolated so the browser print call lives in one place. When a real print
 * bridge arrives — a thermal driver, or a backend PDF endpoint — only this
 * module changes.
 *
 * The document is handed in as content, drawn by PrintHost into its own
 * element, and only that element prints: while a job runs the body carries
 * `printing-document`, and the print stylesheet hides everything else. Before
 * this, window.print() was called with nothing set up, and the till printed
 * the whole screen — cart, buttons and the order dialog — instead of the bill.
 *
 * Whatever renders the customer receipt here must print the document's title
 * (buildPrintDocuments gives it SIMPLIFIED_TAX_INVOICE_TITLE) and draw the
 * template through withTaxInvoiceFields, so the VAT number and VAT line always
 * appear — see types/printing.ts. Group tickets get neither.
 */
export const printService = {
  async print(content: ReactNode, options: { paperSize?: PaperSize } = {}): Promise<void> {
    const paperSize = options.paperSize ?? '80mm';

    if (!showJob) {
      /* No host mounted: the page itself is the best that can be done. */
      window.print();
      return;
    }

    showJob({ content, paperSize });

    /* Two frames: React commits the content, then the browser lays it out. */
    await nextFrame();
    await nextFrame();
    const root = document.getElementById('print-root');
    await imagesReady(root);

    /* Inside the Android / iOS app a WebView cannot print. The drawn receipt
       goes to the app as a standalone page instead — with the page's own
       styles, so it prints exactly as it looks — and the app sends it to the
       phone's print service. */
    if (isNativeApp() && root) {
      try {
        /* A SUNMI till on app 1.0.4+ draws the measured layout itself: about a
           second to paper instead of 20. An app that cannot draw it says so,
           and the HTML goes instead. */
        if (paperSize !== 'a4' && (await nativeDrawsLayouts())) {
          try {
            await callNative({
              type: 'print',
              html: '',
              paperSize,
              title: document.title,
              baseUrl: window.location.origin,
              layout: measurePrintLayout(root),
            });
            return;
          } catch (error) {
            if (!(error instanceof Error && error.message === LAYOUT_FAILED)) throw error;
          }
        }

        const html =
          '<!doctype html><html><head><meta charset="utf-8">' +
          `<style>${pageCss()}</style>` +
          `<style>${PAGE_RULE[paperSize]} html,body{margin:0;background:#fff}` +
          `.receipt-page{width:${root.style.width || '100%'}}</style>` +
          `</head><body><div class="receipt-page">${root.innerHTML}</div></body></html>`;
        await callNative({
          type: 'print',
          html,
          paperSize,
          title: document.title,
          baseUrl: window.location.origin,
        });
      } catch (error) {
        /* The app says exactly what happened: printed, cancelled, or why not. */
        if (error instanceof Error && error.message === PRINT_CANCELLED) throw new PrintCancelledError();
        throw error;
      } finally {
        showJob(null);
      }
      return;
    }

    const pageStyle = document.createElement('style');
    pageStyle.textContent = PAGE_RULE[paperSize];
    document.head.appendChild(pageStyle);
    document.body.classList.add('printing-document');

    /* Cleared on afterprint, not straight after print(): some browsers return
       from print() before the page has actually been sent to the printer. */
    await new Promise<void>((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        window.removeEventListener('afterprint', finish);
        document.body.classList.remove('printing-document');
        pageStyle.remove();
        showJob?.(null);
        resolve();
      };
      window.addEventListener('afterprint', finish);
      window.print();
      /* A browser that never fires afterprint must not leave the screen blank. */
      window.setTimeout(finish, 60_000);
    });
  },
};
