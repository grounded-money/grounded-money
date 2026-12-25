import { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Info, Plus, RefreshCw } from 'lucide-react';
import { getAccounts, refreshBalances } from '../api/plaid';
import { getCategories, getTransactions } from '../api/transactions';
import {
  PlaidLinkHost,
  usePlaidLinkFlow,
} from '../plaid/usePlaidLinkFlow';
import { CategoryIcon } from '../components/CategoryIcon';
import { TxnDetail } from '../components/TxnDetail';
import { TxnRow } from '../components/TxnRow';
import { formatMoney, timeAgo } from '../utils/format';
import type {
  Account,
  AccountsResponse,
  BankItem,
  Category,
  Transaction,
} from '../types';

type GroupKey = 'checking' | 'cards' | 'savings' | 'investments' | 'loans' | 'other';

const GROUPS: { key: GroupKey; label: string }[] = [
  { key: 'checking', label: 'Checking' },
  { key: 'cards', label: 'Credit cards' },
  { key: 'savings', label: 'Savings' },
  { key: 'investments', label: 'Investments' },
  { key: 'loans', label: 'Loans' },
  { key: 'other', label: 'Other' },
];

function groupOf(a: Account): GroupKey {
  if (a.type === 'credit') return 'cards';
  if (a.type === 'investment' || a.type === 'brokerage') return 'investments';
  if (a.type === 'loan') return 'loans';
  if (a.type === 'depository') {
    if (a.subtype === 'savings' || a.subtype === 'money market') {
      return 'savings';
    }
    return 'checking';
  }
  return 'other';
}

function sum(accounts: Account[]) {
  return accounts.reduce((t, a) => t + (a.current ?? 0), 0);
}

function Logo({ item, size = 28 }: { item?: BankItem; size?: number }) {
  const [failed, setFailed] = useState(false);
  if (item?.logo && !failed) {
    return (
      <img
        src={`data:image/png;base64,${item.logo}`}
        alt=""
        width={size}
        height={size}
        style={{ borderRadius: 6, objectFit: 'contain' }}
        onError={() => setFailed(true)}
      />
    );
  }
  const initials = (item?.institution ?? '?').slice(0, 2).toUpperCase();
  return (
    <span
      style={{
        width: size,
        height: size,
        borderRadius: 6,
        background: 'var(--line)',
        color: 'var(--muted)',
        fontSize: size * 0.45,
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      {initials}
    </span>
  );
}

export function Home({
  onSeeAll,
  onReview,
}: {
  onSeeAll?: () => void;
  onReview?: () => void;
}) {
  const [data, setData] = useState<AccountsResponse | null>(null);
  const [recent, setRecent] = useState<Transaction[]>([]);
  const [reviewCount, setReviewCount] = useState(0);
  const [categories, setCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [expanded, setExpanded] = useState<GroupKey | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [showCashInfo, setShowCashInfo] = useState(false);
  const [detail, setDetail] = useState<Transaction | null>(null);

  const load = useCallback(async () => {
    try {
      const [accounts, txns, cats] = await Promise.all([
        getAccounts(),
        getTransactions({ month: 'all', limit: 5 }),
        getCategories(),
      ]);
      setData(accounts);
      setRecent(txns.transactions);
      setReviewCount(txns.reviewCount);
      setCategories(cats.categories);
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : "Can't reach your data.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const link = usePlaidLinkFlow(() => {
    setMessage('');
    load();
  });

  const addAccount = useCallback(async () => {
    const used = data?.connectionsUsed ?? 0;
    if (used >= 10) {
      setConfirming(true);
      return;
    }
    await link.start('create');
  }, [data?.connectionsUsed, link]);

  const doRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      const res = await refreshBalances();
      const failed = res.results.filter((r) => !r.ok);
      setMessage(
        failed.length
          ? `${failed.length} bank${failed.length > 1 ? 's' : ''} failed to refresh`
          : '',
      );
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Refresh failed');
    } finally {
      setRefreshing(false);
    }
  }, [load]);

  const grouped = useMemo(() => {
    const map = new Map<GroupKey, Account[]>();
    for (const g of GROUPS) map.set(g.key, []);
    for (const a of data?.accounts ?? []) {
      map.get(groupOf(a))!.push(a);
    }
    return map;
  }, [data]);

  const categoryById = useMemo(() => {
    const m = new Map<string, Category>();
    for (const c of categories) m.set(c.id, c);
    return m;
  }, [categories]);

  const itemById = useMemo(() => {
    const m = new Map<string, BankItem>();
    for (const i of data?.items ?? []) m.set(i.SK, i);
    return m;
  }, [data]);

  const checking = sum(grouped.get('checking') ?? []);
  const cards = sum(grouped.get('cards') ?? []);
  const cashAfterCards = checking - cards;
  const lastSync = (data?.items ?? [])
    .map((i) => i.lastSync)
    .filter(Boolean)
    .sort()
    .pop();

  if (loading) {
    return (
      <section aria-label="Home">
        <div className="card">
          <p className="muted">Loading accounts…</p>
        </div>
      </section>
    );
  }

  return (
    <section aria-label="Home">
      {link.session && (
        <PlaidLinkHost
          session={link.session}
          onDone={(m) => {
            link.close();
            if (m) setMessage(m);
            load();
          }}
        />
      )}

      {(error || link.error || message) && (
        <p className="error" style={{ margin: '0 0 12px' }}>
          {error || link.error || message}
        </p>
      )}

      {reviewCount > 0 && (
        <button
          className="card review-banner"
          onClick={onReview ?? onSeeAll}
          style={{
            display: 'flex',
            width: '100%',
            alignItems: 'center',
            gap: 10,
            marginBottom: 12,
            textAlign: 'left',
          }}
        >
          <CategoryIcon icon="tag" color="var(--warn)" size={36} />
          <span style={{ flex: 1 }}>
            <span style={{ display: 'block', fontWeight: 600 }}>
              Review transactions
            </span>
            <span className="muted" style={{ fontSize: 13 }}>
              {reviewCount} to check
            </span>
          </span>
          <ChevronRight size={18} className="muted" />
        </button>
      )}

      <div className="card">
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            marginBottom: 12,
          }}
        >
          <h2 style={{ margin: 0, fontSize: 18 }}>Accounts</h2>
          <button
            className="icon-btn"
            aria-label="Add account"
            onClick={addAccount}
            style={{ color: 'var(--accent)' }}
          >
            <Plus size={22} />
          </button>
        </div>

        {confirming && (
          <div
            className="card"
            style={{
              background: 'var(--bg)',
              marginBottom: 12,
              padding: 16,
            }}
          >
            <p style={{ marginTop: 0 }}>
              All {data?.connectionsUsed ?? 0} bank connections have been used.
              Linking another uses one of your remaining{' '}
              {10 - (data?.connectionsUsed ?? 0)} slots. Continue?
            </p>
            <div style={{ display: 'flex', gap: 8 }}>
              <button
                className="btn btn-secondary"
                onClick={() => setConfirming(false)}
              >
                Cancel
              </button>
              <button
                className="btn"
                onClick={async () => {
                  setConfirming(false);
                  await link.start('create');
                }}
              >
                Link bank
              </button>
            </div>
          </div>
        )}

        {GROUPS.map(({ key, label }) => {
          const accounts = grouped.get(key) ?? [];
          if (accounts.length === 0) return null;
          const total = sum(accounts);
          const isOpen = expanded === key;
          return (
            <div key={key} style={{ borderTop: '1px solid var(--line)' }}>
              <button
                onClick={() => setExpanded(isOpen ? null : key)}
                style={{
                  display: 'flex',
                  width: '100%',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '12px 0',
                  minHeight: 44,
                }}
                aria-expanded={isOpen}
              >
                <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <ChevronDown
                    size={18}
                    style={{
                      transform: isOpen ? 'rotate(180deg)' : 'none',
                      transition: 'transform 0.15s',
                      color: 'var(--muted)',
                    }}
                  />
                  {label}
                  <span className="muted" style={{ fontSize: 13 }}>
                    {accounts.length}
                  </span>
                </span>
                <span style={{ fontWeight: 600 }}>{formatMoney(total)}</span>
              </button>
              {isOpen &&
                accounts.map((a) => (
                  <div
                    key={a.SK}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 10,
                      padding: '8px 0 8px 26px',
                      minHeight: 44,
                    }}
                  >
                    <Logo item={itemById.get(a.itemId)} />
                    <span style={{ flex: 1, minWidth: 0 }}>
                      <span
                        style={{
                          display: 'block',
                          fontSize: 15,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {a.nickname}
                      </span>
                      <span className="muted" style={{ fontSize: 13 }}>
                        ···{a.mask ?? '----'} |{' '}
                        {itemById.get(a.itemId)?.institution ?? ''}
                      </span>
                    </span>
                    {itemById.get(a.itemId)?.status !== 'ok' && (
                      <button
                        className="btn btn-secondary"
                        style={{ minHeight: 32, padding: '4px 10px', fontSize: 13 }}
                        onClick={() => link.start('update', a.itemId)}
                      >
                        Reconnect
                      </button>
                    )}
                    <span style={{ fontWeight: 500 }}>
                      {formatMoney(a.current)}
                    </span>
                  </div>
                ))}
            </div>
          );
        })}

        {(checking !== 0 || cards !== 0) && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '12px 0',
              borderTop: '1px solid var(--line)',
            }}
          >
            <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              Cash after cards
              <button
                className="icon-btn"
                aria-label="What is cash after cards?"
                aria-expanded={showCashInfo}
                onClick={() => setShowCashInfo((v) => !v)}
                style={{ width: 28, height: 28 }}
              >
                <Info size={16} />
              </button>
            </span>
            <span style={{ fontWeight: 600 }}>{formatMoney(cashAfterCards)}</span>
          </div>
        )}
        {showCashInfo && (checking !== 0 || cards !== 0) && (
          <p className="muted" style={{ margin: '0 0 8px', fontSize: 13 }}>
            Your checking balance minus your credit card balances — the cash
            you truly have once card balances are covered.
          </p>
        )}

        {data && data.accounts.length === 0 && (
          <p className="muted" style={{ margin: '12px 0 0' }}>
            No accounts yet. Tap + to link a bank.
          </p>
        )}

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            marginTop: 12,
            color: 'var(--muted)',
            fontSize: 13,
          }}
        >
          <span>
            {lastSync
              ? `Updated ${timeAgo(lastSync)}`
              : 'Never synced'}{' '}
            ·{' '}
            <button
              onClick={doRefresh}
              disabled={refreshing}
              style={{ color: 'var(--accent)', display: 'inline-flex', alignItems: 'center', gap: 4 }}
            >
              <RefreshCw size={13} />
              {refreshing ? 'Refreshing…' : 'Refresh'}
            </button>
          </span>
          <span className="muted">
            {data?.connectionsUsed ?? 0} of 10 connections used
          </span>
        </div>
      </div>

      <div className="card" style={{ marginTop: 12 }}>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            marginBottom: 8,
          }}
        >
          <h2 style={{ margin: 0, fontSize: 18 }}>Recent activity</h2>
          {onSeeAll && (
            <button
              onClick={onSeeAll}
              style={{ color: 'var(--accent)', fontSize: 14 }}
            >
              See all
            </button>
          )}
        </div>
        {recent.length === 0 ? (
          <p className="muted" style={{ margin: '8px 0 0' }}>
            No transactions yet. They appear here after the first sync.
          </p>
        ) : (
          recent.map((t) => (
            <TxnRow
              key={t.id}
              txn={t}
              category={categoryById.get(t.categoryId)}
              onClick={() => setDetail(t)}
            />
          ))
        )}
      </div>

      {detail && (
        <TxnDetail
          txn={detail}
          categories={categories}
          onClose={() => setDetail(null)}
          onUpdated={(updated) => {
            const prev = recent.find((r) => r.id === updated.id);
            setDetail(updated);
            setRecent((list) =>
              list.map((x) => (x.id === updated.id ? updated : x)),
            );
            if (prev) {
              const wasReview =
                !prev.reviewed && prev.categoryId === 'uncategorized';
              const isReview =
                !updated.reviewed && updated.categoryId === 'uncategorized';
              if (wasReview && !isReview) {
                setReviewCount((c) => Math.max(0, c - 1));
              } else if (!wasReview && isReview) {
                setReviewCount((c) => c + 1);
              }
            }
          }}
          onDeleted={() => {
            setDetail(null);
            load();
          }}
        />
      )}
    </section>
  );
}
