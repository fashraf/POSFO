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
  | { type: 'print'; html: string; paperSize: string; title: string; baseUrl: string }
  | { type: 'download'; filename: string; mimeType: string; base64: string }
  | { type: 'openSettings' }
  | { type: 'deviceInfo' };

/** What the app reports about the device it runs on (request 'deviceInfo'). */
export interface NativeDeviceInfo {
  manufacturer: string;
  model: string;
  appVersion: string;
  /** True on a SUNMI till with a built-in printer. */
  sunmi: boolean;
  /** The built-in printer's state (READY, ERR_PAPER_OUT…), or null without one. */
  printer: string | null;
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
