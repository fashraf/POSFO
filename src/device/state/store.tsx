import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useAuth } from '@/features/auth/context/AuthContext';
import { useSession } from '@/contexts/SessionContext';
import { callNative, isNativeApp } from '@/lib/nativeApp';
import { STRINGS, type Lang, type Strings } from '../strings';
import {
  buildRequest,
  deviceService,
  isFinalRefusal,
  isNetworkFailure,
  OrderRefused,
  totalsOf,
  type AppliedDiscount,
  type DeviceCategory,
  type DeviceItem,
  type DeviceLine,
  type DeviceOrder,
  type DevicePayment,
  type DeviceTotals,
} from './service';

export type AddResult = 'added' | 'out_of_stock';

export type PrintResult = { ok: boolean; cancelled?: boolean; message?: string };

interface DeviceContextValue {
  t: Strings;
  lang: Lang;
  setLang: (lang: Lang) => void;
  theme: 'light' | 'dark';
  setTheme: (theme: 'light' | 'dark') => void;
  autoPrint: boolean;
  setAutoPrint: (on: boolean) => void;
  confirmPayment: boolean;
  setConfirmPayment: (on: boolean) => void;

  signedIn: boolean;
  userName: string;
  branchId: string | null;
  branchName: string;
  signOut: () => Promise<void>;
  /** May open the cash drawer (pos.open_drawer: owner, manager). */
  canOpenDrawer: boolean;

  items: DeviceItem[];
  categories: DeviceCategory[];
  catalogState: 'loading' | 'ready' | 'error';
  reloadCatalog: () => Promise<void>;

  lines: DeviceLine[];
  add: (item: DeviceItem) => AddResult;
  setQty: (id: string, qty: number) => AddResult;
  clear: () => void;
  discount: AppliedDiscount | null;
  totals: DeviceTotals;

  orders: DeviceOrder[];
  ordersState: 'loading' | 'ready' | 'error';
  reloadOrders: () => Promise<void>;
  placeOrder: (payment: DevicePayment) => Promise<DeviceOrder>;
  sync: () => Promise<void>;
  syncing: boolean;
  lastSync: string | null;
  online: boolean;
  /** Waiting to be sent. Refused orders are not counted here. */
  pendingCount: number;
  /** Refused by the server and waiting for a manager. */
  failedCount: number;
  /** Cash orders taken offline, waiting for the branch's drawer to open. */
  drawerWaitCount: number;
  /** The drawer was closed when this till last asked (kept for offline). */
  drawerLastClosed: boolean;
  /** What the till learned about the drawer: remembered for offline orders. */
  noteDrawer: (open: boolean) => void;
  /** Open the branch's drawer, then send what was waiting for it. */
  openDrawer: (openingCashH: number) => Promise<void>;
  /** Bumped after every refresh, so screens with their own figures re-read them. */
  refreshTick: number;
  /** Catalog, orders and figures again (pull-to-refresh). */
  refreshAll: () => Promise<void>;
  print: (order: DeviceOrder) => Promise<PrintResult>;
}

const Ctx = createContext<DeviceContextValue | null>(null);

export function useDevice(): DeviceContextValue {
  const value = useContext(Ctx);
  if (!value) throw new Error('useDevice must be used inside <DeviceProvider>.');
  return value;
}

const SETTINGS_KEY = 'nz-device-v1';

interface Settings {
  lang?: Lang;
  theme?: 'light' | 'dark';
  autoPrint?: boolean;
  confirmPayment?: boolean;
}

const loadSettings = (): Settings => {
  try {
    return JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}') as Settings;
  } catch {
    return {};
  }
};

/* The queue of orders taken while the server could not be reached. Kept on
   the device, per user and branch, until they sync: the customer has paid.
   Orders the server refused stay here too, marked failed, for good — the
   phone never deletes a paid order (QA N20). */
const queueKey = (userId: string, branchId: string | null) => `nz-device-queue:${userId}:${branchId ?? '-'}`;

/* The last catalog and order list, so a till restarted without network can
   still sell (QA N17). Per user and branch, like the queue. */
const cacheKey = (kind: 'catalog' | 'orders', userId: string, branchId: string | null) =>
  `nz-device-${kind}:${userId}:${branchId ?? '-'}`;

/* Who was signed in and where: with no network at start the session cannot
   load the branch list, and without the branch the queue key — and so the
   unsent orders — would seem to vanish. */
const LAST_KEY = 'nz-device-last';

interface LastPlace {
  userId: string;
  branchId: string;
  branchNameAr: string;
  branchNameEn: string;
}

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* Storage refused or full: the data stays in memory until the app closes. */
  }
}

/* The unpaid cart, between app launches. */
const cartKeyOf = (userId: string, branchId: string | null) => `nz-device-cart:${userId}:${branchId ?? '-'}`;
const CART_KEEP_MS = 12 * 60 * 60 * 1000;
interface SavedCart {
  at: number;
  lines: DeviceLine[];
}

/* Orders queued by an earlier version carry no sync state: they are pending. */
const loadQueue = (key: string): DeviceOrder[] =>
  readJson<DeviceOrder[]>(key, []).map((o) => ({
    ...o,
    syncState: o.syncState ?? 'pending',
    synced: false,
    returnedH: o.returnedH ?? null,
  }));

const saveQueue = (key: string, queue: DeviceOrder[]) => writeJson(key, queue);

/** How often the till re-reads the catalog, orders and figures while on screen. */
const REFRESH_EVERY_MS = 2 * 60_000;

/* With orders waiting, sooner: a phone on Wi-Fi whose server was down never
   sees an 'online' event when the server comes back. */
const RETRY_PENDING_MS = 30_000;

export function DeviceProvider({ children }: { children: ReactNode }) {
  const saved = useRef(loadSettings()).current;
  const auth = useAuth();
  const session = useSession();

  /* Arabic by default; the web app's own language choice if one was made. */
  const [lang, setLang] = useState<Lang>(() => {
    if (saved.lang) return saved.lang;
    try {
      return localStorage.getItem('app.language') === 'en' ? 'en' : 'ar';
    } catch {
      return 'ar';
    }
  });
  const [theme, setTheme] = useState<'light' | 'dark'>(saved.theme ?? 'light');
  const [autoPrint, setAutoPrint] = useState(saved.autoPrint ?? true);
  const [confirmPayment, setConfirmPayment] = useState(saved.confirmPayment ?? false);

  useEffect(() => {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify({ lang, theme, autoPrint, confirmPayment }));
    } catch {
      /* private mode; settings simply do not persist */
    }
  }, [lang, theme, autoPrint, confirmPayment]);

  const t = STRINGS[lang] as Strings;

  /* Direction on the document too, so the browser's own scrollbars, text
     selection and autofill follow the language. */
  useEffect(() => {
    document.documentElement.setAttribute('dir', t.dir);
    document.documentElement.setAttribute('lang', t.lang);
  }, [t.dir, t.lang]);

  /* The app's own screens (offline page, admin PIN) speak the till's language. */
  useEffect(() => {
    if (isNativeApp()) callNative({ type: 'setLanguage', lang }).catch(() => undefined);
  }, [lang]);

  const signedIn = auth.status === 'authenticated' && Boolean(session.user);
  const userId = session.user?.id ?? '';
  const userName = (lang === 'ar' ? session.user?.nameAr : session.user?.nameEn) || session.user?.nameEn || '';

  /* The session's branch, or — while it cannot be loaded (offline start) —
     the one this user last worked at on this device. */
  const activeBranch = session.activeBranch;
  const [last, setLast] = useState<LastPlace | null>(() => readJson<LastPlace | null>(LAST_KEY, null));
  useEffect(() => {
    if (!userId || !activeBranch) return;
    const next: LastPlace = {
      userId,
      branchId: activeBranch.id,
      branchNameAr: activeBranch.nameAr,
      branchNameEn: activeBranch.nameEn,
    };
    writeJson(LAST_KEY, next);
    setLast(next);
  }, [userId, activeBranch]);
  const remembered = last && last.userId === userId ? last : null;
  const branchId = activeBranch?.id ?? remembered?.branchId ?? null;
  const branchName =
    (activeBranch
      ? lang === 'ar' ? activeBranch.nameAr : activeBranch.nameEn
      : lang === 'ar' ? remembered?.branchNameAr : remembered?.branchNameEn) ?? '';

  /* Nothing is loaded until the branch is known, or known to be unknowable:
     loading for "no branch" first and the real one a moment later sent every
     request twice. */
  const ready = signedIn && (branchId != null || !session.loading);
  const canOpenDrawer = session.can('pos.open_drawer');

  /* Real connectivity, not a guess. */
  const [online, setOnline] = useState(typeof navigator === 'undefined' ? true : navigator.onLine);
  useEffect(() => {
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    return () => {
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
    };
  }, []);

  /*───────────────────────────────────────────────────────── catalog ──*/

  const [items, setItems] = useState<DeviceItem[]>([]);
  const [categories, setCategories] = useState<DeviceCategory[]>([]);
  const [catalogState, setCatalogState] = useState<'loading' | 'ready' | 'error'>('loading');
  const catalogKey = cacheKey('catalog', userId, branchId);
  const haveItems = useRef(false);

  /* The saved copy first, so the till can sell before (or without) the network. */
  useEffect(() => {
    if (!userId) return;
    const saved = readJson<{ items: DeviceItem[]; categories: DeviceCategory[] } | null>(catalogKey, null);
    setItems(saved?.items ?? []);
    setCategories(saved?.categories ?? []);
    haveItems.current = Boolean(saved?.items.length);
    setCatalogState(saved ? 'ready' : 'loading');
  }, [catalogKey, userId]);

  const reloadCatalog = useCallback(async () => {
    if (!haveItems.current) setCatalogState('loading');
    try {
      const result = await deviceService.catalog(branchId);
      setItems(result.items);
      setCategories(result.categories);
      haveItems.current = result.items.length > 0;
      writeJson(catalogKey, result);
      setCatalogState('ready');
    } catch {
      /* With a saved copy on screen, a failed refresh is not an error: the
         till keeps selling from it and tries again on the next refresh. */
      setCatalogState(haveItems.current ? 'ready' : 'error');
    }
  }, [branchId, catalogKey]);

  useEffect(() => {
    if (ready) void reloadCatalog();
  }, [ready, reloadCatalog]);

  /*──────────────────────────────────────────────────────────── cart ──*/

  /*
   * The unpaid cart is kept on the device, so leaving the app (Android Back,
   * a call, the system closing it) does not lose the customer's order. Per
   * cashier and branch. A cart left alone for CART_KEEP_MS is dropped: a
   * half-finished order from yesterday appearing on this morning's till is
   * worse than losing one that was abandoned anyway. Separate from the queue
   * of paid orders, which is never dropped.
   */
  const [lines, setLines] = useState<DeviceLine[]>([]);
  const cartKey = cartKeyOf(userId, branchId);
  const cartLoaded = useRef<string | null>(null);
  const cartJustRead = useRef(false);
  useEffect(() => {
    if (!userId) return;
    const saved = readJson<SavedCart | null>(cartKey, null);
    const fresh = saved && Array.isArray(saved.lines) && Date.now() - saved.at < CART_KEEP_MS;
    setLines(fresh ? saved.lines : []);
    cartLoaded.current = cartKey;
    cartJustRead.current = true;
  }, [cartKey, userId]);
  useEffect(() => {
    /* Not before this cashier's cart was read, nor in the same pass as the
       read (lines still hold the previous cart then): either would overwrite it. */
    if (cartLoaded.current !== cartKey) return;
    if (cartJustRead.current) {
      cartJustRead.current = false;
      return;
    }
    if (lines.length > 0) writeJson(cartKey, { at: Date.now(), lines } satisfies SavedCart);
    else {
      try {
        localStorage.removeItem(cartKey);
      } catch {
        /* Storage refused: nothing kept, nothing to remove. */
      }
    }
  }, [lines, cartKey]);

  const stockOf = useCallback(
    (id: string) => items.find((item) => item.id === id)?.stock ?? null,
    [items],
  );

  /* A stock-tracked product cannot go above what is on hand; the server would
     refuse the sale anyway, after the customer has handed over the money. */
  const add = useCallback(
    (item: DeviceItem): AddResult => {
      const inCart = lines.find((l) => l.id === item.id)?.qty ?? 0;
      const stock = stockOf(item.id);
      if (stock != null && inCart + 1 > stock) return 'out_of_stock';
      setLines((cur) =>
        cur.some((l) => l.id === item.id)
          ? cur.map((l) => (l.id === item.id ? { ...l, qty: l.qty + 1 } : l))
          : [...cur, { ...item, qty: 1 }],
      );
      return 'added';
    },
    [lines, stockOf],
  );

  /* Decrementing to zero removes the line. A row reading "0" is a row the
     cashier then has to remove by hand. */
  const setQty = useCallback(
    (id: string, qty: number): AddResult => {
      const stock = stockOf(id);
      if (stock != null && qty > stock) return 'out_of_stock';
      setLines((cur) => (qty <= 0 ? cur.filter((l) => l.id !== id) : cur.map((l) => (l.id === id ? { ...l, qty } : l))));
      return 'added';
    },
    [stockOf],
  );

  const clear = useCallback(() => setLines([]), []);

  /* The automatic discount, re-resolved as the basket changes — the same rule
     the web till applies, so one order costs the same on either screen. */
  const [discount, setDiscount] = useState<AppliedDiscount | null>(null);
  const roleId = session.role?.id ?? null;
  useEffect(() => {
    let cancelled = false;
    if (lines.length === 0) {
      setDiscount(null);
      return;
    }
    const timer = window.setTimeout(() => {
      deviceService
        .discountFor(lines, { roleId, branchId })
        .then((found) => {
          if (!cancelled) setDiscount(found);
        })
        .catch(() => {
          if (!cancelled) setDiscount(null);
        });
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [lines, roleId, branchId]);

  const totals = useMemo(() => totalsOf(lines, discount?.amountH ?? 0), [lines, discount]);

  /*────────────────────────────────────────────────────────── orders ──*/

  const qKey = queueKey(userId, branchId);
  const [queue, setQueue] = useState<DeviceOrder[]>([]);
  const queueRef = useRef<DeviceOrder[]>([]);
  useEffect(() => {
    if (!userId) return;
    const loaded = loadQueue(qKey);
    queueRef.current = loaded;
    setQueue(loaded);
  }, [qKey, userId]);

  /* Written through at once — the ref too, so a sync running in the same
     tick sees what the last step changed. */
  const updateQueue = useCallback(
    (next: (cur: DeviceOrder[]) => DeviceOrder[]) => {
      const value = next(queueRef.current);
      queueRef.current = value;
      saveQueue(qKey, value);
      setQueue(value);
    },
    [qKey],
  );

  const ordersKey = cacheKey('orders', userId, branchId);
  const [serverOrders, setServerOrders] = useState<DeviceOrder[]>([]);
  const [ordersState, setOrdersState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [lastSync, setLastSync] = useState<string | null>(null);
  const haveOrders = useRef(false);

  useEffect(() => {
    if (!userId) return;
    const saved = readJson<{ orders: DeviceOrder[]; at: string | null } | null>(ordersKey, null);
    setServerOrders(saved?.orders ?? []);
    setLastSync(saved?.at ?? null);
    haveOrders.current = Boolean(saved);
    setOrdersState(saved ? 'ready' : 'loading');
  }, [ordersKey, userId]);

  const reloadOrders = useCallback(async () => {
    if (!haveOrders.current) setOrdersState('loading');
    try {
      const fresh = await deviceService.orders(branchId);
      const at = new Date().toISOString();
      setServerOrders(fresh);
      haveOrders.current = true;
      writeJson(ordersKey, { orders: fresh, at });
      setOrdersState('ready');
      setLastSync(at);
    } catch {
      setOrdersState(haveOrders.current ? 'ready' : 'error');
    }
  }, [branchId, ordersKey]);

  useEffect(() => {
    if (ready) void reloadOrders();
  }, [ready, reloadOrders]);

  /* Unsent and refused orders first — they are the ones that need attention.
     One the server now has (a sync raced the list) shows once, as synced. */
  const orders = useMemo(() => {
    const known = new Set(serverOrders.map((o) => o.saleId));
    return [...queue.filter((o) => !o.saleId || !known.has(o.saleId)), ...serverOrders];
  }, [queue, serverOrders]);

  const cashierName = userName || session.user?.nameEn || '';

  /* Home's figures are its own request; this tells it when to read them again. */
  const [refreshTick, setRefreshTick] = useState(0);
  const refreshAll = useCallback(async () => {
    await Promise.all([reloadCatalog(), reloadOrders()]);
    setRefreshTick((n) => n + 1);
  }, [reloadCatalog, reloadOrders]);

  const placeOrder = useCallback(
    async (payment: DevicePayment): Promise<DeviceOrder> => {
      /* A local id first, sent as the idempotency key: an order that times
         out can be retried without creating a second sale when the first one
         actually landed. */
      const draft: DeviceOrder = {
        localId: deviceService.newLocalId(),
        id: null,
        saleId: null,
        at: new Date().toISOString(),
        lines: lines.map((l) => ({ ...l })),
        ...totals,
        payment,
        status: 'paid',
        synced: false,
        syncState: 'pending',
        returnedH: null,
        cashierName,
        discountId: discount?.id ?? null,
        discountGrossH: discount?.amountH ?? 0,
      };
      /* The request is fixed now and stored with the order: a retry, and a
         report to the manager if it is refused, carry exactly this body. */
      draft.request = buildRequest(draft, branchId);

      try {
        const confirmed = await deviceService.placeOrder(draft, { branchId, cashierName });
        setServerOrders((cur) => [confirmed, ...cur]);
        setLines([]);
        void reloadCatalog(); // stock moved
        setRefreshTick((n) => n + 1);
        return confirmed;
      } catch (error) {
        /* No answer from the server: kept on the device and marked pending.
           Never discarded — the customer has already paid. A refusal (stale
           price, no stock, drawer closed) is thrown to the screen instead:
           nothing was taken. */
        if (isNetworkFailure(error)) {
          updateQueue((cur) => [draft, ...cur]);
          setLines([]);
          return draft;
        }
        throw error;
      }
    },
    [lines, totals, discount, cashierName, branchId, updateQueue, reloadCatalog],
  );

  /** Mark one queued order. */
  const patchQueued = useCallback(
    (localId: string, patch: (o: DeviceOrder) => DeviceOrder) =>
      updateQueue((cur) => cur.map((o) => (o.localId === localId ? patch(o) : o))),
    [updateQueue],
  );

  /* The drawer as last seen online, per branch, so an order taken offline can
     say up front that it will wait for the drawer. */
  const drawerKey = `nz-device-drawer:${branchId ?? '-'}`;
  const [drawerLastClosed, setDrawerLastClosed] = useState(false);
  useEffect(() => setDrawerLastClosed(readJson<boolean>(drawerKey, false)), [drawerKey]);
  const noteDrawer = useCallback(
    (open: boolean) => {
      writeJson(drawerKey, !open);
      setDrawerLastClosed(!open);
    },
    [drawerKey],
  );

  const [syncing, setSyncing] = useState(false);
  const syncBusy = useRef(false);
  const lastRun = useRef(0);

  /**
   * Send what is waiting, settle what was refused, then read everything again.
   *
   *  1. Pending orders, oldest first. No answer → stop, still offline. A final
   *     refusal (422 insufficient_stock, drawer_closed…) → the order is marked
   *     failed, kept, never sent again.
   *  2. Failed orders not yet reported → POST /api/sales/offline-issues, with
   *     the exact request that was refused. Retried on every sync until it
   *     lands; then the order reads «أُبلغ المدير».
   *  3. Where the manager has got to (GET …/by-local): posted → it becomes an
   *     ordinary synced order with its invoice; refunded → «مُسترد».
   *  4. Catalog, orders and figures again — «مزامنة الآن» used to send the
   *     queue only, so a new product waited for a re-login (QA F03).
   */
  const sync = useCallback(async () => {
    if (syncBusy.current) return;
    syncBusy.current = true;
    lastRun.current = Date.now();
    setSyncing(true);
    let reachable = true;
    try {
      const pending = queueRef.current.filter((o) => o.syncState === 'pending').reverse();
      for (const order of pending) {
        if (!order.request) patchQueued(order.localId, (o) => ({ ...o, request: buildRequest(o, branchId) }));
        const current = queueRef.current.find((o) => o.localId === order.localId) ?? order;
        try {
          const confirmed = await deviceService.placeOrder(current, { branchId, cashierName });
          updateQueue((cur) => cur.filter((o) => o.localId !== order.localId));
          setServerOrders((cur) => [confirmed, ...cur.filter((o) => o.saleId !== confirmed.saleId)]);
        } catch (error) {
          /* A closed drawer is not a final refusal: the order is fine, the
             branch just has no drawer to take the cash into yet. It waits,
             and goes as soon as someone opens the drawer — here or on the
             web — instead of landing on the manager as refused. */
          if (error instanceof OrderRefused && error.code === 'drawer_closed') {
            patchQueued(order.localId, (o) => ({ ...o, waitingForDrawer: true }));
            noteDrawer(false);
            continue;
          }
          if (isFinalRefusal(error)) {
            patchQueued(order.localId, (o) => ({
              ...o,
              syncState: 'failed',
              issue: {
                issueId: null,
                status: 'unreported',
                errorCode: error.code,
                errorMessage: error.message,
                occurredAt: new Date().toISOString(),
                note: null,
              },
            }));
            continue;
          }
          /* Offline, or a session to renew: the rest wait for the next sync. */
          reachable = !isNetworkFailure(error);
          break;
        }
      }
      if (!reachable) return;

      for (const order of queueRef.current.filter((o) => o.syncState === 'failed' && !o.issue?.issueId)) {
        try {
          const reported = await deviceService.reportIssue(order, branchId);
          patchQueued(order.localId, (o) => ({
            ...o,
            issue: { ...o.issue!, issueId: reported.issueId, status: reported.status === 'posted' || reported.status === 'refunded' ? reported.status : 'open' },
          }));
        } catch (error) {
          if (isNetworkFailure(error)) return;
          /* Refused or not available yet: it stays unreported and is tried
             again on the next sync. */
        }
      }

      const watched = queueRef.current.filter((o) => o.syncState === 'failed');
      if (watched.length > 0) {
        try {
          const states = await deviceService.issueStates(watched.map((o) => o.localId));
          for (const state of states) {
            if (state.status === 'posted' && state.saleId) {
              const local = queueRef.current.find((o) => o.localId === state.localId);
              if (!local) continue;
              let posted: DeviceOrder;
              try {
                posted = await deviceService.order(state.saleId, state.localId);
              } catch {
                posted = { ...local, id: state.invoiceNumber, saleId: state.saleId, synced: true, syncState: 'synced' };
              }
              posted = { ...posted, issue: { ...local.issue!, issueId: state.issueId, status: 'posted', note: state.note } };
              updateQueue((cur) => cur.filter((o) => o.localId !== state.localId));
              setServerOrders((cur) => [posted, ...cur.filter((o) => o.saleId !== posted.saleId)]);
            } else if (state.status === 'refunded') {
              patchQueued(state.localId, (o) => ({
                ...o,
                syncState: 'refunded',
                issue: { ...o.issue!, issueId: state.issueId, status: 'refunded', note: state.note },
              }));
            } else {
              patchQueued(state.localId, (o) => ({
                ...o,
                issue: { ...o.issue!, issueId: state.issueId, status: 'open' },
              }));
            }
          }
        } catch {
          /* Asked again on the next sync. */
        }
      }

      await refreshAll();
    } finally {
      syncBusy.current = false;
      setSyncing(false);
    }
  }, [branchId, cashierName, updateQueue, patchQueued, refreshAll, noteDrawer]);

  /* Back online with orders waiting: send them without being asked. */
  useEffect(() => {
    if (online && signedIn && queueRef.current.some((o) => o.syncState === 'pending' || o.syncState === 'failed')) void sync();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when connectivity returns
  }, [online, signedIn]);

  /* Kept fresh without being asked (QA N06: Home showed 54-minute-old orders
     while «متصل»): every two minutes while the till is on screen, and when it
     comes back to the screen — unlocked, or switched back to. A resume within
     twenty seconds of the last run is skipped. */
  const syncRef = useRef(sync);
  syncRef.current = sync;
  useEffect(() => {
    if (!ready) return;
    const visible = () => typeof document === 'undefined' || document.visibilityState === 'visible';
    const timer = window.setInterval(() => {
      if (visible() && navigator.onLine) void syncRef.current();
    }, REFRESH_EVERY_MS);
    const resume = () => {
      if (visible() && navigator.onLine && Date.now() - lastRun.current > 20_000) void syncRef.current();
    };
    document.addEventListener('visibilitychange', resume);
    window.addEventListener('focus', resume);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', resume);
      window.removeEventListener('focus', resume);
    };
  }, [ready]);

  const waiting = queue.some((o) => o.syncState === 'pending');
  useEffect(() => {
    if (!ready || !waiting) return;
    const timer = window.setInterval(() => {
      if (navigator.onLine && Date.now() - lastRun.current > RETRY_PENDING_MS / 2) void syncRef.current();
    }, RETRY_PENDING_MS);
    return () => window.clearInterval(timer);
  }, [ready, waiting]);

  const openDrawer = useCallback(
    async (openingCashH: number) => {
      if (!branchId) return;
      await deviceService.openDrawer(branchId, openingCashH);
      noteDrawer(true);
      void syncRef.current();
    },
    [branchId, noteDrawer],
  );

  const print = useCallback((order: DeviceOrder) => deviceService.print(order, { branchName }), [branchName]);

  const value: DeviceContextValue = {
    t,
    lang,
    setLang,
    theme,
    setTheme,
    autoPrint,
    setAutoPrint,
    confirmPayment,
    setConfirmPayment,
    signedIn,
    userName,
    branchId,
    branchName,
    signOut: auth.signOut,
    canOpenDrawer,
    items,
    categories,
    catalogState,
    reloadCatalog,
    lines,
    add,
    setQty,
    clear,
    discount,
    totals,
    orders,
    ordersState,
    reloadOrders,
    placeOrder,
    sync,
    syncing,
    lastSync,
    online,
    pendingCount: queue.filter((o) => o.syncState === 'pending').length,
    failedCount: queue.filter((o) => o.syncState === 'failed').length,
    drawerWaitCount: queue.filter((o) => o.syncState === 'pending' && o.waitingForDrawer).length,
    drawerLastClosed,
    noteDrawer,
    openDrawer,
    refreshTick,
    refreshAll,
    print,
  };

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
