import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  ChevronLeft,
  Tag,
  TrendingUp,
} from 'lucide-react';
import {
  getNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  type AppNotification,
} from '../api/notifications';
import { getTransactions } from '../api/transactions';
import { timeAgo } from '../utils/format';

function NoteIcon({ type }: { type: string }) {
  const common = { size: 18 } as const;
  switch (type) {
    case 'budget':
      return <AlertTriangle {...common} style={{ color: 'var(--warn)' }} />;
    case 'price':
      return <TrendingUp {...common} style={{ color: 'var(--accent)' }} />;
    case 'weekly':
      return <CalendarClock {...common} style={{ color: 'var(--accent)' }} />;
    default:
      return <Tag {...common} className="muted" />;
  }
}

export function Notifications({
  onBack,
  onReview,
}: {
  onBack?: () => void;
  onReview?: () => void;
}) {
  const [notes, setNotes] = useState<AppNotification[] | null>(null);
  const [reviewCount, setReviewCount] = useState(0);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await getNotifications();
      setNotes(res.notifications);
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : "Can't load notifications");
    }
    getTransactions({ review: '1', limit: 1 })
      .then((r) => setReviewCount(r.reviewCount))
      .catch(() => {});
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const markRead = async (n: AppNotification) => {
    if (n.read) return;
    setNotes(
      (prev) =>
        prev?.map((x) => (x.id === n.id ? { ...x, read: true } : x)) ?? prev,
    );
    try {
      await markNotificationRead(n.id);
    } catch {
      load();
    }
  };

  const markAll = async () => {
    setNotes((prev) => prev?.map((x) => ({ ...x, read: true })) ?? prev);
    try {
      await markAllNotificationsRead();
    } catch {
      load();
    }
  };

  const unread = (notes ?? []).filter((n) => n.read !== true);
  const earlier = (notes ?? []).filter((n) => n.read === true);

  const renderNote = (n: AppNotification) => (
    <button
      key={n.id}
      className="card"
      onClick={() => markRead(n)}
      style={{
        display: 'flex',
        width: '100%',
        gap: 10,
        alignItems: 'flex-start',
        textAlign: 'left',
        marginBottom: 8,
        opacity: n.read ? 0.65 : 1,
      }}
    >
      <span style={{ marginTop: 2, flexShrink: 0 }}>
        <NoteIcon type={n.type} />
      </span>
      <span style={{ flex: 1 }}>
        <span style={{ display: 'block', fontSize: 14, whiteSpace: 'pre-line' }}>
          {n.text}
        </span>
        <span className="muted" style={{ fontSize: 12 }}>
          {timeAgo(n.createdAt)}
        </span>
      </span>
      {n.read !== true && (
        <span
          aria-hidden
          style={{
            width: 8,
            height: 8,
            borderRadius: '50%',
            background: 'var(--accent)',
            marginTop: 6,
            flexShrink: 0,
          }}
        />
      )}
    </button>
  );

  return (
    <section aria-label="Notifications">
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          marginBottom: 12,
        }}
      >
        {onBack && (
          <button className="icon-btn" aria-label="Back" onClick={onBack}>
            <ChevronLeft size={22} />
          </button>
        )}
        <h2 style={{ margin: 0, fontSize: 18, flex: 1 }}>Notifications</h2>
        {unread.length > 0 && (
          <button className="btn btn-secondary" onClick={markAll}>
            Mark all read
          </button>
        )}
      </div>

      {error && <p className="error">{error}</p>}
      {!notes && !error && <p className="muted">Loading…</p>}

      {reviewCount > 0 && (
        <button
          className="card"
          onClick={onReview}
          style={{
            display: 'flex',
            width: '100%',
            gap: 10,
            alignItems: 'center',
            textAlign: 'left',
            marginBottom: 12,
          }}
        >
          <Tag size={18} style={{ color: 'var(--warn)', flexShrink: 0 }} />
          <span style={{ flex: 1 }}>
            <span style={{ display: 'block', fontWeight: 600 }}>
              To do
            </span>
            <span className="muted" style={{ fontSize: 13 }}>
              {reviewCount} transaction{reviewCount === 1 ? '' : 's'} to
              categorize
            </span>
          </span>
        </button>
      )}

      {notes?.length === 0 && (
        <div className="card">
          <p className="muted" style={{ margin: 0 }}>
            No notifications yet. Budget warnings, price changes and the weekly
            summary show up here — and in Slack.
          </p>
        </div>
      )}

      {unread.length > 0 && (
        <>
          <h3 className="muted" style={{ fontSize: 13, margin: '4px 0 8px' }}>
            New
          </h3>
          {unread.map(renderNote)}
        </>
      )}
      {earlier.length > 0 && (
        <>
          <h3 className="muted" style={{ fontSize: 13, margin: '12px 0 8px' }}>
            Earlier
          </h3>
          {earlier.map(renderNote)}
        </>
      )}
    </section>
  );
}
