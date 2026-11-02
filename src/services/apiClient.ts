import { API_BASE_URL } from '@/config/env';
import { tokenStore } from './tokenStore';
import { HttpError } from './http';
import type { Language } from '@/i18n';

/**
 * The real network layer.
 *
 * Adds the bearer token, asks for the right language, and refreshes the session
 * once when a token has expired. Everything above this file works in terms of
 * services and never sees a status code.
 */

export interface ApiRequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  query?: Record<string, string | number | boolean | undefined | null>;
  body?: unknown;
  signal?: AbortSignal;
  /** Skip the bearer token — only the auth endpoints need this. */
  anonymous?: boolean;
}

/** The error shape the API returns, carrying both languages. */
interface ApiErrorBody {
  code: string;
  messageEn: string;
  messageAr: string;
  fieldErrors?: Record<string, string[]>;
  traceId?: string;
}

let currentLanguage: Language = 'ar';

/** The route the user was on before this one. Set by the router. */
let previousPagePath: string | null = null;

export function setPreviousPage(path: string | null): void {
  previousPagePath = path;
}

/** Kept in step with the UI so responses come back in the right language. */
export function setApiLanguage(language: Language): void {
  currentLanguage = language;
}

function buildUrl(path: string, query?: ApiRequestOptions['query']): string {
  const base = API_BASE_URL.replace(/\/$/, '');
  const suffix = path.startsWith('/') ? path : `/${path}`;

  // With an empty base this resolves against the current origin, which is what
  // the proxy expects. With a base set it targets that host instead.
  const url = new URL(`${base}${suffix}`, window.location.origin);

  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value === undefined || value === null || value === '') continue;
      url.searchParams.set(key, String(value));
    }
  }

  return url.toString();
}

/**
 * What a refresh came to.
 *
 * - `ok`: a new access token is in memory.
 * - `rejected`: the server said no (the refresh token is spent, revoked or
 *   unknown). The session is over; the stored token has been cleared.
 * - `offline`: no answer, or the server is down (5xx, 429). Nothing is known
 *   about the session, so it is kept: a till that restarts without network
 *   must not be signed out for it (QA N17), and a server mid-deploy must not
 *   sign out every cashier at once.
 */
export type RefreshOutcome = 'ok' | 'rejected' | 'offline';

/**
 * Only one refresh runs at a time.
 *
 * Without this, a page that fires six requests on load would send six refreshes
 * the moment the token expires — and because refresh tokens rotate, five of them
 * would fail and sign the person out.
 */
let refreshInFlight: Promise<RefreshOutcome> | null = null;

export async function refreshSession(): Promise<RefreshOutcome> {
  if (refreshInFlight) return refreshInFlight;

  refreshInFlight = (async (): Promise<RefreshOutcome> => {
    const refreshToken = tokenStore.getRefreshToken();
    if (!refreshToken) return 'rejected';

    let response: Response;
    try {
      response = await fetch(buildUrl('/api/auth/refresh'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken }),
      });
    } catch {
      return 'offline';
    }

    try {
      if (response.status >= 500 || response.status === 429 || response.status === 408) return 'offline';

      if (!response.ok) {
        tokenStore.clear();
        return 'rejected';
      }

      const session = (await response.json()) as {
        accessToken: string;
        refreshToken: string;
        expiresAtUtc: string;
      };

      tokenStore.setSession(session.accessToken, session.expiresAtUtc, session.refreshToken);
      return 'ok';
    } catch {
      /* A body that is not the session: a proxy's error page. Not a verdict. */
      return 'offline';
    }
  })().finally(() => {
    refreshInFlight = null;
  });

  return refreshInFlight;
}

function unreachable(): HttpError {
  return new HttpError({
    status: 0,
    code: 'network_unreachable',
    message:
      currentLanguage === 'ar'
        ? 'تعذّر الوصول إلى الخادم. تحقّق من الاتصال.'
        : 'Could not reach the server. Check your connection.',
  });
}

async function send<T>(path: string, options: ApiRequestOptions, retry: boolean): Promise<T> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'Accept-Language': currentLanguage,
  };

  /* Where the user is, and where they came from.
   *
   * The audit trail records both. Referer is not used: browsers strip it on
   * same-origin navigations and it says nothing about client-side routing,
   * which is how this app moves between pages. */
  if (typeof window !== 'undefined') {
    headers['X-Current-Page'] = window.location.pathname;
    if (previousPagePath) headers['X-Previous-Page'] = previousPagePath;
  }

  if (options.body !== undefined && !(options.body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
  }

  if (!options.anonymous) {
    /* No access token in memory (a reload, a restart, or it ran out) but a
       refresh token to get one: refresh first. Sending the request bare is
       certain to come back 401 and only then refresh (QA N12: every page
       load opened with a failed /api/auth/me). */
    if (!tokenStore.getAccessToken() && tokenStore.getRefreshToken()) {
      const refreshed = await refreshSession();
      if (refreshed === 'offline') throw unreachable();
      if (refreshed === 'rejected') {
        window.dispatchEvent(new CustomEvent('nazad:session-expired'));
        throw new HttpError({
          status: 401,
          code: 'session_expired',
          message:
            currentLanguage === 'ar'
              ? 'انتهت الجلسة. سجّل الدخول من جديد.'
              : 'Your session has ended. Sign in again.',
        });
      }
    }

    const token = tokenStore.getAccessToken();
    if (token) headers.Authorization = `Bearer ${token}`;
  }

  let response: Response;

  try {
    response = await fetch(buildUrl(path, options.query), {
      method: options.method ?? 'GET',
      headers,
      signal: options.signal,
      body:
        options.body === undefined
          ? undefined
          : options.body instanceof FormData
            ? options.body
            : JSON.stringify(options.body),
    });
  } catch {
    /* A failed fetch is the network, not the server. Saying so is more useful
       than a generic error, because the fix is different. */
    throw unreachable();
  }

  /* An expired token is worth one silent retry. A second 401 after a fresh
     token means the session is genuinely gone. */
  if (response.status === 401 && retry && !options.anonymous) {
    const refreshed = await refreshSession();
    if (refreshed === 'ok') return send<T>(path, options, false);

    /* The refresh could not be asked: the session may well be fine. Report
       the network, not an expired session. */
    if (refreshed === 'offline') throw unreachable();

    tokenStore.clear();
    window.dispatchEvent(new CustomEvent('nazad:session-expired'));
  }

  if (response.status === 204) return undefined as T;

  const text = await response.text();
  const payload = text ? JSON.parse(text) : null;

  if (!response.ok) {
    const error = payload as ApiErrorBody | null;

    throw new HttpError({
      status: response.status,
      code: error?.code ?? 'unknown_error',
      /* The API sends both languages; pick the one on screen. */
      message:
        (currentLanguage === 'ar' ? error?.messageAr : error?.messageEn) ??
        (currentLanguage === 'ar' ? 'حدث خطأ ما.' : 'Something went wrong.'),
      fieldErrors: error?.fieldErrors,
    });
  }

  return payload as T;
}

export const api = {
  get: <T>(path: string, options: Omit<ApiRequestOptions, 'method' | 'body'> = {}) =>
    send<T>(path, { ...options, method: 'GET' }, true),

  post: <T>(path: string, body?: unknown, options: ApiRequestOptions = {}) =>
    send<T>(path, { ...options, method: 'POST', body }, true),

  put: <T>(path: string, body?: unknown, options: ApiRequestOptions = {}) =>
    send<T>(path, { ...options, method: 'PUT', body }, true),

  patch: <T>(path: string, body?: unknown, options: ApiRequestOptions = {}) =>
    send<T>(path, { ...options, method: 'PATCH', body }, true),

  delete: <T>(path: string, options: ApiRequestOptions = {}) =>
    send<T>(path, { ...options, method: 'DELETE' }, true),
};
