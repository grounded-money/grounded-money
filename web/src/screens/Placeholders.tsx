import { useState } from 'react';
import { useAuth } from '../auth/AuthContext';
import { LinkedAccounts } from './LinkedAccounts';

function Placeholder({ title }: { title: string }) {
  return (
    <section aria-label={title}>
      <div className="card">
        <h2 style={{ marginTop: 0 }}>{title}</h2>
        <p className="muted">This screen arrives in a later slice.</p>
      </div>
    </section>
  );
}

export function Bills() {
  return <Placeholder title="Bills" />;
}

export function Spending() {
  return <Placeholder title="Spending" />;
}

export function Activity() {
  return <Placeholder title="Activity" />;
}

const menuItems = [
  'Budgets',
  'Net worth',
  'Goals and funds',
  'Watch lists',
  'Categories, tags and rules',
  'Alerts',
  'Import and export',
];

export function More() {
  const { signOut, state } = useAuth();
  const [view, setView] = useState<'menu' | 'linked'>('menu');

  if (view === 'linked') {
    return <LinkedAccounts onBack={() => setView('menu')} />;
  }

  return (
    <section aria-label="More">
      <div
        className="card"
        style={{ display: 'flex', flexDirection: 'column', gap: 4 }}
      >
        <h2 style={{ marginTop: 0, marginBottom: 8 }}>More</h2>
        {state.status === 'signedIn' && state.email && (
          <p className="muted" style={{ margin: '0 0 8px' }}>
            Signed in as {state.email}
          </p>
        )}
        <button
          className="icon-btn"
          style={{ justifyContent: 'flex-start', color: 'var(--text)' }}
          onClick={() => setView('linked')}
        >
          Linked accounts
        </button>
        {menuItems.map((label) => (
          <button
            key={label}
            className="icon-btn"
            style={{ justifyContent: 'flex-start', color: 'var(--muted)' }}
            disabled
          >
            {label}
          </button>
        ))}
        <button
          className="btn btn-secondary"
          style={{ marginTop: 12 }}
          onClick={signOut}
        >
          Sign out
        </button>
      </div>
    </section>
  );
}
