import { useState, type ReactNode } from 'react';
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
import './device.css';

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
  return (
    <DeviceProvider>
      <Shell />
    </DeviceProvider>
  );
}
