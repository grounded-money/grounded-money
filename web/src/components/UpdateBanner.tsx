import { useRegisterSW } from 'virtual:pwa-register/react';

export function UpdateBanner() {
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW(_url, r) {
      if (r) {
        // Check for updates hourly and whenever the app regains focus.
        setInterval(() => r.update(), 60 * 60 * 1000);
      }
    },
  });

  if (!needRefresh) return null;

  return (
    <div
      role="status"
      style={{
        position: 'fixed',
        left: 0,
        right: 0,
        bottom: 'calc(var(--tabbar-h, 64px) + env(safe-area-inset-bottom) + 8px)',
        zIndex: 100,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 12,
        margin: '0 16px',
        padding: '12px 16px',
        background: 'var(--surface)',
        border: '1px solid var(--line)',
        borderRadius: 14,
        boxShadow: '0 8px 24px rgba(0,0,0,0.4)',
      }}
    >
      <span style={{ fontSize: 14 }}>A new version is ready.</span>
      <span style={{ display: 'flex', gap: 8 }}>
        <button
          className="btn btn-secondary"
          onClick={() => setNeedRefresh(false)}
          style={{ minHeight: 36, padding: '6px 12px' }}
        >
          Later
        </button>
        <button
          className="btn"
          onClick={() => updateServiceWorker(true)}
          style={{ minHeight: 36, padding: '6px 12px' }}
        >
          Reload
        </button>
      </span>
    </div>
  );
}
