import { AlertCircle, Inbox, RefreshCw } from 'lucide-react';

/**
 * Shared page states so every screen loads, empties and fails the same
 * way. Page-level fetch errors should use ErrorState (role="alert");
 * small inline form errors keep the plain .error paragraph.
 */

export function Loading({ label = 'Loading…' }: { label?: string }) {
  return (
    <p
      className="muted state-loading"
      role="status"
      style={{ display: 'flex', alignItems: 'center', gap: 8 }}
    >
      <RefreshCw size={14} style={{ animation: 'spin 1s linear infinite' }} />
      {label}
    </p>
  );
}

export function EmptyState({
  title,
  children,
  action,
}: {
  title: string;
  children?: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <div className="card state-empty">
      <Inbox size={22} className="muted" aria-hidden />
      <p style={{ fontWeight: 600, margin: 0 }}>{title}</p>
      {children && <div className="muted" style={{ fontSize: 14 }}>{children}</div>}
      {action}
    </div>
  );
}

export function ErrorState({
  message,
  onRetry,
}: {
  message: string;
  onRetry?: () => void;
}) {
  return (
    <div className="state-error" role="alert">
      <AlertCircle size={16} aria-hidden style={{ flexShrink: 0, marginTop: 2 }} />
      <span style={{ flex: 1 }}>{message}</span>
      {onRetry && (
        <button className="btn btn-secondary" onClick={onRetry}>
          Try again
        </button>
      )}
    </div>
  );
}
