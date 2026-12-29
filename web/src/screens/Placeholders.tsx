import { ChevronRight } from 'lucide-react';
import { useAuth } from '../auth/AuthContext';
import { LinkedAccounts } from './LinkedAccounts';
import { Organize } from './Organize';
import { ImportExport } from './ImportExport';
import { Budgets } from './Budgets';
import { WatchLists } from './WatchLists';
import { NetWorth } from './NetWorth';
import { Goals } from './Goals';
import { Notifications } from './Notifications';
import { Alerts } from './Alerts';

export type MoreView =
  | 'menu'
  | 'linked'
  | 'organize'
  | 'import'
  | 'budgets'
  | 'watchlists'
  | 'networth'
  | 'goals'
  | 'notifications'
  | 'alerts';

export function More({
  view,
  onViewChange,
  onReview,
}: {
  view: MoreView;
  onViewChange: (v: MoreView) => void;
  onReview?: () => void;
}) {
  const { signOut, state } = useAuth();
  const setView = onViewChange;

  if (view === 'linked') {
    return <LinkedAccounts onBack={() => setView('menu')} />;
  }
  if (view === 'organize') {
    return <Organize onBack={() => setView('menu')} />;
  }
  if (view === 'import') {
    return <ImportExport onBack={() => setView('menu')} />;
  }
  if (view === 'budgets') {
    return <Budgets onBack={() => setView('menu')} />;
  }
  if (view === 'watchlists') {
    return <WatchLists onBack={() => setView('menu')} />;
  }
  if (view === 'networth') {
    return <NetWorth onBack={() => setView('menu')} />;
  }
  if (view === 'goals') {
    return (
      <Goals
        onBack={() => setView('menu')}
        onOpenBudgets={() => setView('budgets')}
      />
    );
  }
  if (view === 'notifications') {
    return (
      <Notifications onBack={() => setView('menu')} onReview={onReview} />
    );
  }
  if (view === 'alerts') {
    return <Alerts onBack={() => setView('menu')} />;
  }

  return (
    <section className="more-page" aria-label="More">
      <header className="more-heading">
        <h2>More</h2>
        {state.status === 'signedIn' && state.email && (
          <p className="muted">
            Signed in as {state.email}
          </p>
        )}
      </header>
      <nav className="more-menu card" aria-label="Settings">
        <button className="more-menu-item" onClick={() => setView('budgets')}>
          <span>Budgets</span>
          <ChevronRight size={20} aria-hidden />
        </button>
        <button className="more-menu-item" onClick={() => setView('networth')}>
          <span>Net worth</span>
          <ChevronRight size={20} aria-hidden />
        </button>
        <button className="more-menu-item" onClick={() => setView('goals')}>
          <span>Goals and funds</span>
          <ChevronRight size={20} aria-hidden />
        </button>
        <button className="more-menu-item" onClick={() => setView('linked')}>
          <span>Linked accounts</span>
          <ChevronRight size={20} aria-hidden />
        </button>
        <button className="more-menu-item" onClick={() => setView('organize')}>
          <span>Categories, tags and rules</span>
          <ChevronRight size={20} aria-hidden />
        </button>
        <button className="more-menu-item" onClick={() => setView('import')}>
          <span>Import and export</span>
          <ChevronRight size={20} aria-hidden />
        </button>
        <button
          className="more-menu-item"
          onClick={() => setView('watchlists')}
        >
          <span>Watch lists</span>
          <ChevronRight size={20} aria-hidden />
        </button>
        <button className="more-menu-item" onClick={() => setView('alerts')}>
          <span>Alerts</span>
          <ChevronRight size={20} aria-hidden />
        </button>
      </nav>
      <button
        className="btn btn-secondary more-sign-out"
        onClick={signOut}
      >
        Sign out
      </button>
    </section>
  );
}
