import { callNative, callNativeWithin, isNativeApp } from '@/lib/nativeApp';

/**
 * Where the session lives.
 *
 * The access token is held in memory only. localStorage is readable by any
 * script on the page, so a single XSS flaw would hand an attacker a working
 * session; keeping it in a module variable means it dies with the tab.
 *
 * The refresh token is the awkward one. Ideally it is an httpOnly cookie the
 * browser handles and JavaScript cannot read. Until the API sets that cookie,
 * it sits in sessionStorage — narrower than localStorage because it clears when
 * the tab closes, and it survives a refresh so people are not signed out on F5.
 *
 * Inside the Android / iOS app (POSAPP) that same rule signed the cashier out
 * on every restart (QA N05): the WebView's sessionStorage does not survive the
 * app being closed. So in the app the refresh token is also handed to the app,
 * which keeps it in the phone's secure store (Android Keystore / iOS
 * Keychain), and `hydrate()` asks for it back before the session is restored.
 * An app too old to have that store (1.0.2 and earlier) gets localStorage
 * instead — inside the app only; a browser keeps the sessionStorage rule.
 *
 * Next to the token, a copy of who signed in (the AuthSession: id, name, role,
 * permissions, branches — nothing secret) is kept in the same place, so a till
 * that starts with no network can stay signed in and keep selling (QA N17).
 */

const REFRESH_KEY = 'nazad.refresh';
const PROFILE_KEY = 'nazad.session';

let accessToken: string | null = null;
let expiresAt: number | null = null;

/** True inside POSAPP. Its WebView marks the user agent and adds a bridge. */
function inApp(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /NazadPOSApp\//.test(navigator.userAgent) || isNativeApp();
}

/**
 * Whether the app's secure store answered. Null until tried; false on an app
 * that predates it, which then uses localStorage.
 */
let vault: boolean | null = null;

function local(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function session(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

/** Keep the refresh token past a restart, inside the app only. */
function persist(token: string | null): void {
  if (!inApp()) return;

  const fallback = () => {
    vault = false;
    try {
      if (token) local()?.setItem(REFRESH_KEY, token);
      else local()?.removeItem(REFRESH_KEY);
    } catch {
      /* Storage refused: the cashier signs in again after a restart. */
    }
  };

  if (vault === false || !isNativeApp()) {
    fallback();
    return;
  }

  callNative({ type: 'secureSet', key: REFRESH_KEY, value: token })
    .then(() => {
      vault = true;
      /* A copy left by an older app version must not outlive the move. */
      try {
        local()?.removeItem(REFRESH_KEY);
      } catch {
        /* nothing to remove */
      }
    })
    .catch(fallback);
}

export const tokenStore = {
  getAccessToken(): string | null {
    if (!accessToken || !expiresAt) return null;

    /* Treat a token that expires within thirty seconds as already expired, so a
       request does not set off mid-flight. */
    if (Date.now() > expiresAt - 30_000) return null;

    return accessToken;
  },

  setSession(token: string, expiresAtUtc: string, refreshToken: string): void {
    accessToken = token;
    expiresAt = new Date(expiresAtUtc).getTime();

    try {
      session()?.setItem(REFRESH_KEY, refreshToken);
    } catch {
      /* Private browsing can refuse storage. The session still works for this
         tab; the person just signs in again after a refresh. */
    }
    persist(refreshToken);
  },

  getRefreshToken(): string | null {
    try {
      return session()?.getItem(REFRESH_KEY) ?? null;
    } catch {
      return null;
    }
  },

  /**
   * Bring back a refresh token kept by the app across a restart. Called once
   * before the session is restored; a no-op in a browser, or when this tab
   * already has one.
   */
  async hydrate(): Promise<void> {
    if (!inApp() || tokenStore.getRefreshToken()) return;

    let token: string | null = null;
    if (isNativeApp()) {
      try {
        token = await callNativeWithin<string | null>({ type: 'secureGet', key: REFRESH_KEY }, 3000);
        vault = true;
      } catch {
        vault = false;
      }
    }
    if (!token) {
      try {
        token = local()?.getItem(REFRESH_KEY) ?? null;
      } catch {
        token = null;
      }
      /* Moved into the secure store from now on. */
      if (token && vault) persist(token);
    }
    if (!token) return;

    try {
      session()?.setItem(REFRESH_KEY, token);
    } catch {
      /* Without sessionStorage the restore below simply finds nothing. */
    }
  },

  /** Who signed in, for a restart without network. Not a credential. */
  saveProfile(profile: unknown): void {
    try {
      const text = JSON.stringify(profile);
      session()?.setItem(PROFILE_KEY, text);
      if (inApp()) local()?.setItem(PROFILE_KEY, text);
    } catch {
      /* Without it an offline restart shows sign-in; nothing else changes. */
    }
  },

  loadProfile<T>(): T | null {
    try {
      const text = session()?.getItem(PROFILE_KEY) ?? (inApp() ? local()?.getItem(PROFILE_KEY) : null);
      return text ? (JSON.parse(text) as T) : null;
    } catch {
      return null;
    }
  },

  clear(): void {
    accessToken = null;
    expiresAt = null;

    try {
      session()?.removeItem(REFRESH_KEY);
      session()?.removeItem(PROFILE_KEY);
      if (inApp()) local()?.removeItem(PROFILE_KEY);
    } catch {
      /* Nothing to do. */
    }
    persist(null);
  },

  get hasSession(): boolean {
    return accessToken !== null || tokenStore.getRefreshToken() !== null;
  },
};
