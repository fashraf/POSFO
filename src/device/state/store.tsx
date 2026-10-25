import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useAuth } from '@/features/auth/context/AuthContext';
import { useSession } from '@/contexts/SessionContext';
import { STRINGS, type Lang, type Strings } from '../strings';
import {
  deviceService,
  isNetworkFailure,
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
  branchName: string;
  signOut: () => Promise<void>;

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
  pendingCount: number;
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
   the device, per user and branch, until they sync: the customer has paid. */
const queueKey = (userId: string, branchId: string | null) => `nz-device-queue:${userId}:${branchId ?? '-'}`;

const loadQueue = (key: string): DeviceOrder[] => {
  try {
    return JSON.parse(localStorage.getItem(key) ?? '[]') as DeviceOrder[];
  } catch {
    return [];
  }
};

const saveQueue = (key: string, queue: DeviceOrder[]) => {
  try {
    localStorage.setItem(key, JSON.stringify(queue));
  } catch {
    /* Storage refused: the order stays in memory until the app closes. */
  }
};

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

  const signedIn = auth.status === 'authenticated' && Boolean(session.user);
  const userId = session.user?.id ?? '';
  const branchId = session.activeBranch?.id ?? null;
  const userName = (lang === 'ar' ? session.user?.nameAr : session.user?.nameEn) || session.user?.nameEn || '';
  const branchName = (lang === 'ar' ? session.activeBranch?.nameAr : session.activeBranch?.nameEn) ?? '';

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

  const reloadCatalog = useCallback(async () => {
    setCatalogState('loading');
    try {
      const result = await deviceService.catalog(branchId);
      setItems(result.items);
      setCategories(result.categories);
      setCatalogState('ready');
    } catch {
      setCatalogState('error');
    }
  }, [branchId]);

  useEffect(() => {
    if (signedIn) void reloadCatalog();
  }, [signedIn, reloadCatalog]);

  /*──────────────────────────────────────────────────────────── cart ──*/

  /* The cart deliberately does not persist: a half-finished order from
     yesterday appearing on this morning's till is worse than losing one that
     was abandoned anyway. */
  const [lines, setLines] = useState<DeviceLine[]>([]);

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
  useEffect(() => {
    if (userId) setQueue(loadQueue(qKey));
  }, [qKey, userId]);

  const updateQueue = useCallback(
    (next: (cur: DeviceOrder[]) => DeviceOrder[]) =>
      setQueue((cur) => {
        const value = next(cur);
        saveQueue(qKey, value);
        return value;
      }),
    [qKey],
  );

  const [serverOrders, setServerOrders] = useState<DeviceOrder[]>([]);
  const [ordersState, setOrdersState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [lastSync, setLastSync] = useState<string | null>(null);

  const reloadOrders = useCallback(async () => {
    setOrdersState('loading');
    try {
      setServerOrders(await deviceService.orders(branchId));
      setOrdersState('ready');
      setLastSync(new Date().toISOString());
    } catch {
      setOrdersState('error');
    }
  }, [branchId]);

  useEffect(() => {
    if (signedIn) void reloadOrders();
  }, [signedIn, reloadOrders]);

  /* Unsent orders first — they are the ones that need attention. */
  const orders = useMemo(() => [...queue, ...serverOrders], [queue, serverOrders]);

  const cashierName = userName || session.user?.nameEn || '';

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
        cashierName,
        discountId: discount?.id ?? null,
        discountGrossH: discount?.amountH ?? 0,
      };

      try {
        const confirmed = await deviceService.placeOrder(draft, { branchId, cashierName });
        setServerOrders((cur) => [confirmed, ...cur]);
        setLines([]);
        void reloadCatalog(); // stock moved
        return confirmed;
      } catch (error) {
        /* No answer from the server: kept on the device and marked pending.
           Never discarded — the customer has already paid. A refusal (stale
           price, no stock) is thrown to the screen instead: nothing was taken. */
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

  const [syncing, setSyncing] = useState(false);
  const sync = useCallback(async () => {
    setSyncing(true);
    try {
      for (const order of queue) {
        try {
          const confirmed = await deviceService.placeOrder(order, { branchId, cashierName });
          updateQueue((cur) => cur.filter((o) => o.localId !== order.localId));
          setServerOrders((cur) => [confirmed, ...cur.filter((o) => o.saleId !== confirmed.saleId)]);
        } catch (error) {
          if (isNetworkFailure(error)) break; // still offline; try again later
          /* Refused for good (e.g. an item no longer sold). It stays in the
             queue, visible, for the manager to settle from the web. */
        }
      }
      await reloadOrders();
    } finally {
      setSyncing(false);
    }
  }, [queue, branchId, cashierName, updateQueue, reloadOrders]);

  /* Back online with orders waiting: send them without being asked. */
  useEffect(() => {
    if (online && queue.length > 0 && signedIn && !syncing) void sync();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when connectivity returns
  }, [online, signedIn]);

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
    branchName,
    signOut: auth.signOut,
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
    pendingCount: queue.length,
  };

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
