import { useEffect, useState, type ReactNode } from 'react';
import { DeviceProvider, useDevice } from './state/store';
import type { DeviceOrder } from './state/service';
import Login from './screens/Login';
import Home from './screens/Home';
import NewOrder from './screens/NewOrder';
import Review from './screens/Review';
import Success from './screens/Success';
import Orders from './screens/Orders';
import Settings from './screens/Settings';
import { Nav, type Tab } from './components/ui';
import { useAuth } from '@/features/auth/context/AuthContext';
import { callNative, isNativeApp } from '@/lib/nativeApp';
import { warmPrintSetup } from '@/features/printing/printSale';
import './device.css';

/**
 * The offline shell (public/sw.js): lets the till start with no internet
 * (QA N17). Registered here, so only the handheld screens install it — the
 * web app in an office browser is unaffected — and only in a production
 * build, where the files have the hashed names the worker relies on.
 *
 * Once it is active the page hands it the files it already loaded (they were
 * fetched before the worker existed), then tells the app the till is cached,
 * so the app retries quietly on a failed start instead of showing its
 * offline page.
 */
let shellRegistered = false;
function registerOfflineShell() {
  if (shellRegistered || !import.meta.env.PROD || typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  shellRegistered = true;
  navigator.serviceWorker
    .register('/sw.js')
    .then(() => navigator.serviceWorker.ready)
    .then((registration) => {
      const urls = performance
        .getEntriesByType('resource')
        .map((entry) => entry.name)
        .filter((name) => name.startsWith(`${window.location.origin}/assets/`));
      registration.active?.postMessage({ type: 'cache-urls', urls });
      if (isNativeApp()) callNative({ type: 'shellCached' }).catch(() => undefined);
    })
    .catch(() => {
      /* No worker (an http:// server that is not localhost cannot have one):
         the till still works online, as before. */
    });
}

/**
 * The handheld application: order taking and billing only. Everything else —
 * products, staff, reports — is managed from the web.
 *
 * Fixed to the viewport with its own scroll regions — a POS that scrolls as a
 * page loses the total and the pay button at the worst moment.
 */
function Shell() {
  const { t, theme, signedIn } = useDevice();
  const { initialising } = useAuth();
  const [tab, setTab] = useState<Tab>('home');
  const [screen, setScreen] = useState<'items' | 'review' | 'done'>('items');
  const [placed, setPlaced] = useState<DeviceOrder | null>(null);

  /* The receipt's profile and template, loaded once signed in rather than
     at the first sale. */
  useEffect(() => {
    if (signedIn && !initialising) warmPrintSetup();
  }, [signedIn, initialising]);

  const go = (next: Tab) => {
    setTab(next);
    setScreen('items');
  };

  const frame = (children: ReactNode, withNav = true) => (
    <div className={`nz-app ${theme === 'dark' ? 'nz-dark' : ''}`} dir={t.dir} lang={t.lang}>
      {children}
      {withNav && <Nav tab={tab} onTab={go} />}
    </div>
  );

  /* The stored session is still being checked: nothing yet, rather than a
     sign-in screen that flashes up and vanishes. */
  if (initialising) return frame(<div className="nz-body" />, false);
  if (!signedIn) return frame(<Login />, false);

  if (tab === 'home') return frame(<Home onNewOrder={() => go('new')} onOrders={() => go('orders')} />);
  if (tab === 'orders') return frame(<Orders onNewOrder={() => go('new')} />);
  if (tab === 'more') return frame(<Settings />);

  /* The success screen offers its own next steps, so the bottom navigation
     stays out of its way. */
  if (screen === 'done' && placed) {
    return frame(
      <Success
        order={placed}
        onNewOrder={() => {
          setPlaced(null);
          setScreen('items');
        }}
        onViewOrder={() => {
          setPlaced(null);
          go('orders');
        }}
      />,
      false,
    );
  }

  if (screen === 'review') {
    return frame(
      <Review
        onBack={() => setScreen('items')}
        onPlaced={(order) => {
          setPlaced(order);
          setScreen('done');
        }}
      />,
      false,
    );
  }

  return frame(<NewOrder onReview={() => setScreen('review')} />);
}

export default function DeviceApp() {
  registerOfflineShell();
  return (
    <DeviceProvider>
      <Shell />
    </DeviceProvider>
  );
}
