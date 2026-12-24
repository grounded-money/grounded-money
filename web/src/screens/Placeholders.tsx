import { useAuth } from '../auth/AuthContext';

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

export function Home() {
  return <Placeholder title="Home" />;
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

export function More() {
  const { signOut, state } = useAuth();
  return (
    <section aria-label="More">
      <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <h2 style={{ marginTop: 0 }}>More</h2>
        {state.status === 'signedIn' && state.email && (
          <p className="muted" style={{ margin: 0 }}>
            Signed in as {state.email}
          </p>
        )}
        <button className="btn btn-secondary" onClick={signOut}>
          Sign out
        </button>
      </div>
    </section>
  );
}
