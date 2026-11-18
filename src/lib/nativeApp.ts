/**
 * The Android / iOS app (POSAPP), when this page is running inside it.
 *
 * The app is a WebView around this same web app. A WebView cannot print
 * (window.print() does nothing) or save a download, so for those two jobs the
 * page asks the app instead, through the JavaScript channel it adds:
 *
 *   window.PosAppBridge.postMessage(JSON)    page → app
 *   window.PosAppBridgeResult(id, ok, error, data) app → page, when the job is done
 *
 * In a browser there is no bridge and none of this runs.
 */

interface PosAppBridge {
  postMessage(message: string): void;
}

declare global {
  interface Window {
    PosAppBridge?: PosAppBridge;
    PosAppBridgeResult?: (id: string, ok: boolean, error: string | null, data?: unknown) => void;
  }
}

export type NativeRequest =
  | { type: 'print'; html: string; paperSize: string; title: string; baseUrl: string; layout?: PrintLayout }
  | { type: 'download'; filename: string; mimeType: string; base64: string }
  | { type: 'openSettings' }
  | { type: 'deviceInfo' }
  /* The phone's secure store (Android Keystore / iOS Keychain), for the
     refresh token only — the app refuses any other key. App 1.0.3 and later;
     an older app answers "Unknown request" and the caller falls back. */
  | { type: 'secureGet'; key: string }
  | { type: 'secureSet'; key: string; value: string | null }
  /* The app's own screens (offline page, admin PIN) follow the till's language. */
  | { type: 'setLanguage'; lang: string }
  /* The service worker has the till cached: a failed load is worth a quiet retry. */
  | { type: 'shellCached' };

/** What the app answers when the cashier closes the print dialog without printing. */
export const PRINT_CANCELLED = 'print_cancelled';

/** What the app answers when it could not draw a layout; the page then sends the HTML. */
export const LAYOUT_FAILED = 'layout_failed';

/**
 * A receipt as the page laid it out, for the app to draw straight onto the
 * printer's picture (app 1.0.4 and later, SUNMI tills). Turning the HTML into
 * a PDF and then a picture took 18–20 s on a SUNMI V2; drawing this takes
 * well under one. CSS pixels, measured from the receipt's top-left corner.
 */
export interface PrintLayout {
  width: number;
  height: number;
  texts: PrintText[];
  rules: { x: number; y: number; w: number; dashed: boolean }[];
  /**
   * `crisp`: a code to be scanned (the ZATCA QR), drawn without smoothing and
   * in pure black and white. An app older than 1.0.9 ignores it and draws it
   * like the logo.
   */
  images: { x: number; y: number; w: number; h: number; src: string; crisp?: boolean }[];
}

export interface PrintText {
  x: number;
  y: number;
  w: number;
  h: number;
  text: string;
  size: number;
  bold: boolean;
  rtl: boolean;
  /** Which side of its box the text keeps to if the app's font is wider or narrower. */
  anchor: 'left' | 'right' | 'center';
}

/** What the app reports about the device it runs on (request 'deviceInfo'). */
export interface NativeDeviceInfo {
  manufacturer: string;
  model: string;
  appVersion: string;
  /** True on a SUNMI till with a built-in printer. */
  sunmi: boolean;
  /** The built-in printer's state (READY, ERR_PAPER_OUT…), or null without one. */
  printer: string | null;
  /** The app draws a PrintLayout itself (1.0.4 and later). */
  printLayout?: boolean;
}

/** True inside the app. */
export function isNativeApp(): boolean {
  return typeof window !== 'undefined' && Boolean(window.PosAppBridge);
}

const pending = new Map<string, { resolve: (data: unknown) => void; reject: (error: Error) => void }>();

function listen() {
  if (window.PosAppBridgeResult) return;
  window.PosAppBridgeResult = (id, ok, error, data) => {
    const job = pending.get(id);
    if (!job) return;
    pending.delete(id);
    if (ok) job.resolve(data);
    else job.reject(new Error(error ?? 'The app could not finish the request.'));
  };
}

/**
 * Ask the app to do something; resolves when it says it is done. The print
 * dialog stays open as long as the cashier needs, so there is no timeout.
 */
export function callNative<T = void>(request: NativeRequest): Promise<T> {
  const bridge = window.PosAppBridge;
  if (!bridge) return Promise.reject(new Error('Not running inside the app.'));

  listen();
  const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return new Promise<T>((resolve, reject) => {
    pending.set(id, { resolve: (data) => resolve(data as T), reject });
    bridge.postMessage(JSON.stringify({ id, ...request }));
  });
}

/**
 * callNative with a deadline, for requests the page waits on at startup: an
 * app that never answers must not leave the till on a blank screen.
 */
export function callNativeWithin<T = void>(request: NativeRequest, ms: number): Promise<T> {
  return Promise.race([
    callNative<T>(request),
    new Promise<T>((_, reject) => window.setTimeout(() => reject(new Error('The app did not answer.')), ms)),
  ]);
}

let drawsLayouts: Promise<boolean> | null = null;

/**
 * True when the app prints a PrintLayout: a SUNMI till on app 1.0.4 or later.
 * Asked once per page load; an app that does not answer counts as no.
 */
export function nativeDrawsLayouts(): Promise<boolean> {
  if (!isNativeApp()) return Promise.resolve(false);
  drawsLayouts ??= callNativeWithin<NativeDeviceInfo>({ type: 'deviceInfo' }, 5000)
    .then((info) => Boolean(info?.sunmi && info.printLayout))
    .catch(() => {
      drawsLayouts = null;
      return false;
    });
  return drawsLayouts;
}

/** Every stylesheet the page has, as text, so a printed copy looks the same. */
export function pageCss(): string {
  const parts: string[] = [];
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      for (const rule of Array.from(sheet.cssRules)) parts.push(rule.cssText);
    } catch {
      /* A stylesheet from another origin cannot be read; the receipt does not
         depend on any. */
    }
  }
  return parts.join('\n');
}

/** UTF-8 text to base64, safely for Arabic. */
export function textToBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  bytes.forEach((byte) => {
    binary += String.fromCharCode(byte);
  });
  return btoa(binary);
}
