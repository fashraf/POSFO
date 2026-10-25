import { ROUTES } from '@/routes/paths';
import { isNativeApp } from './nativeApp';

/**
 * The Android / iOS app (POSAPP) is for taking orders and billing at the
 * counter. Everything else — catalog, stock, staff, finance, settings — is
 * managed from the web, where there is a screen and a keyboard for it.
 *
 * Inside the app, then, only these pages exist: the menus show nothing else,
 * and any other address (a link on the dashboard, a notification) lands on
 * the dashboard instead. A phone's ordinary browser still gets the full app.
 */
export const APP_ROUTES: readonly string[] = [ROUTES.dashboard, ROUTES.pos, ROUTES.sales, '/profile'];

/** Navigation entries shown in the app, by id (config/navigation.ts). */
export const APP_NAV_IDS: ReadonlySet<string> = new Set(['dashboard', 'pos', 'sales']);

/** True inside POSAPP: its WebView adds NazadPOSApp to the user agent and a bridge object. */
export function isMobileApp(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /NazadPOSApp\//.test(navigator.userAgent) || isNativeApp();
}

/** Whether a path may be opened inside the app. */
export function allowedInApp(path: string): boolean {
  return APP_ROUTES.some((route) => path === route || path.startsWith(`${route}/`));
}
