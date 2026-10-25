import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { attachPrintHost, type PrintJob } from '@/services/printService';
import type { PaperSize } from '@/types/company';

/**
 * The printable width of each paper. A thermal head prints narrower than its
 * roll — about 72mm on an 80mm roll and 48mm on a 58mm one — and a receipt
 * laid out wider than that loses its right-hand column off the edge.
 */
const PRINT_WIDTH: Record<PaperSize, string> = {
  '58mm': '48mm',
  '80mm': '72mm',
  a4: '100%',
};

/**
 * Where documents are drawn to be printed.
 *
 * Mounted once at the app root. It renders into its own element directly under
 * <body>, outside the app, so the print stylesheet can show it alone. Hidden
 * on screen; nothing in it is ever seen except on paper.
 */
export function PrintHost() {
  const [job, setJob] = useState<PrintJob | null>(null);

  useEffect(() => {
    attachPrintHost(setJob);
    return () => attachPrintHost(null);
  }, []);

  return createPortal(
    <div id="print-root" aria-hidden style={{ width: job ? PRINT_WIDTH[job.paperSize] : undefined }}>
      {job?.content}
    </div>,
    document.body,
  );
}
