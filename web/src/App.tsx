import { useState } from 'react';
import { Bell, Settings } from 'lucide-react';
import { AuthProvider } from './auth/AuthProvider';
import { useAuth } from './auth/AuthContext';
import { SignIn } from './screens/SignIn';
import { Home } from './screens/Home';
import { Activity } from './screens/Activity';
import { More, type MoreView } from './screens/Placeholders';
import { Bills } from './screens/Bills';
import { Spending } from './screens/Spending';
import { TabBar, type Tab } from './components/TabBar';
import { UpdateBanner } from './components/UpdateBanner';
import './app.css';

function todayLabel() {
  return new Date().toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
}

interface ScreenProps {
  onSeeAll?: () => void;
  onReview?: () => void;
  onOpenBudgets?: () => void;
  onOpenNetWorth?: () => void;
  onOpenGoals?: () => void;
  rootViewResetToken?: number;
  reviewOnly?: boolean;
  onExitReview?: () => void;
}

const screens: Record<Tab, (p: ScreenProps) => JSX.Element> = {
  home: Home,
  bills: Bills,
  spending: Spending,
  activity: Activity,
  more: () => <></>, // replaced below; needs view props
};

function Shell() {
  const { state } = useAuth();
  const [tab, setTab] = useState<Tab>('home');
  const [activityReview, setActivityReview] = useState(false);
  const [moreView, setMoreView] = useState<MoreView>('menu');
  const [spendingRootResetToken, setSpendingRootResetToken] = useState(0);

  if (state.status === 'loading') {
    return (
      <div className="signin">
        <p className="muted">Loading…</p>
      </div>
    );
  }
  if (state.status !== 'signedIn') {
    return <SignIn />;
  }

  const Screen = screens[tab];
  const onSeeAll = () => {
    setActivityReview(false);
    setTab('activity');
  };
  const onReview = () => {
    setActivityReview(true);
    setTab('activity');
  };
  const onOpenBudgets = () => {
    setMoreView('budgets');
    setTab('more');
  };
  const onOpenNetWorth = () => {
    setMoreView('networth');
    setTab('more');
  };
  const onOpenGoals = () => {
    setMoreView('goals');
    setTab('more');
  };
  const onOpenNotifications = () => {
    setMoreView('notifications');
    setTab('more');
  };
  const onTabChange = (nextTab: Tab) => {
    if (nextTab === 'more') setMoreView('menu');
    if (nextTab === 'spending') {
      setSpendingRootResetToken((token) => token + 1);
    }
    setTab(nextTab);
  };
  return (
    <div className="app">
      <div className="app-main-column">
        <header className="app-header">
          <button
            className="icon-btn"
            aria-label="Settings"
            onClick={() => setTab('more')}
          >
            <Settings size={22} />
          </button>
          <span className="date">{todayLabel()}</span>
          <button
            className="icon-btn"
            aria-label="Notifications"
            onClick={onOpenNotifications}
          >
            <Bell size={22} />
          </button>
        </header>
        <main className={`main${tab === 'activity' ? ' main-activity' : ''}`}>
          {tab === 'more' ? (
            <More
              view={moreView}
              onViewChange={setMoreView}
              onReview={onReview}
            />
          ) : (
            <Screen
              onSeeAll={onSeeAll}
              onReview={onReview}
              onOpenBudgets={onOpenBudgets}
              onOpenNetWorth={onOpenNetWorth}
              onOpenGoals={onOpenGoals}
              rootViewResetToken={spendingRootResetToken}
              reviewOnly={activityReview}
              onExitReview={() => setActivityReview(false)}
            />
          )}
        </main>
      </div>
      <TabBar active={tab} onChange={onTabChange} />
    </div>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <Shell />
      <UpdateBanner />
    </AuthProvider>
  );
}
