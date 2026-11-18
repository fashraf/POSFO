import { useMemo } from 'react';
import qrcode from 'qrcode-generator';
import { cn } from '@/lib/cn';

/** A Phase 2 payload (nine tags, ~500 characters) rather than Phase 1's five (~100). */
function isSigned(payload: string): boolean {
  return payload.length > 200;
}

/**
 * The ZATCA QR as an image: black on white, a whole number of pixels per
 * module and the four-module quiet zone the standard asks for.
 *
 * The payload is the base64 TLV the server fixed when it wrote the sale
 * (sales.Sale.ZatcaQrPayload); nothing here builds or changes it. A GIF data
 * URL, so the browser, the print dialog and the SUNMI app (which draws the
 * layout's images itself) all get the same picture.
 */
export function zatcaQrDataUrl(payload: string): string {
  /* A signed payload makes a dense symbol; level L keeps its modules large
     enough for a 58mm thermal printer. Phase 1's short payload keeps M. */
  const qr = qrcode(0, isSigned(payload) ? 'L' : 'M');
  qr.addData(payload, 'Byte');
  qr.make();
  const cell = 4;
  return qr.createDataURL(cell, 4 * cell);
}

export function ZatcaQr({ payload, className }: { payload: string; className?: string }) {
  const src = useMemo(() => zatcaQrDataUrl(payload), [payload]);
  return (
    <img
      src={src}
      alt="ZATCA QR"
      /* printLayout.ts passes this on, so the app draws it sharp and in pure
         black and white instead of smoothing and dithering it like a logo. */
      data-print-crisp=""
      className={cn(isSigned(payload) ? 'h-52 w-52' : 'h-36 w-36', className)}
      style={{ imageRendering: 'pixelated' }}
    />
  );
}
