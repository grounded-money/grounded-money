import { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Info, Plus, RefreshCw, Wallet } from 'lucide-react';
import { getAccounts, refreshBalances } from '../api/plaid';
import { getBudgets, type BudgetsResponse } from '../api/budgets';
import { getNetWorth, type NetWorthResponse } from '../api/networth';
import { getGoals, type Goal } from '../api/goals';
import { getCategories, getTransactions } from '../api/transactions';
import {
  PlaidLinkHost,
  usePlaidLinkFlow,
} from '../plaid/usePlaidLinkFlow';
import { CategoryIcon } from '../components/CategoryIcon';
import { AreaChart, GoalChart } from '../components/charts';
import { TxnDetail } from '../components/TxnDetail';
import { TxnRow } from '../components/TxnRow';
import { ErrorState, Loading } from '../components/States';
import {
  formatCompactMoneyForAxis,
  formatMoney,
  timeAgo,
  currentMonthNY,
  shiftMonth,
  todayNY,
} from '../utils/format';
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
  if (a.manual) {
    if (a.manualKind === 'debt') {
      return a.debtKind === 'loan' ? 'loans' : 'cards';
    }
    if (a.assetGroup === 'investments' || a.assetGroup === 'crypto') {
      return 'investments';
    }
    if (a.assetGroup === 'cash') return 'savings';
    return 'other';
  }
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
  onOpenBudgets,
  onOpenNetWorth,
  onOpenGoals,
}: {
  onSeeAll?: () => void;
  onReview?: () => void;
  onOpenBudgets?: () => void;
  onOpenNetWorth?: () => void;
  onOpenGoals?: () => void;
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
  const [budget, setBudget] = useState<BudgetsResponse | null>(null);
  const [netWorth, setNetWorth] = useState<NetWorthResponse | null>(null);
  const [goals, setGoals] = useState<Goal[]>([]);

  const load = useCallback(async () => {
    try {
      // Recent activity only needs the current + previous month — fetching
      // 'all' would read every transaction partition on each home load.
      const month = currentMonthNY();
      const [accounts, curTxns, prevTxns, cats, bud, nw, gl] = await Promise.all([
        getAccounts(),
        getTransactions({ month, limit: 5 }),
        getTransactions({ month: shiftMonth(month, -1), limit: 5 }),
        getCategories(),
        getBudgets(month).catch(() => null),
        getNetWorth('1M', true).catch(() => null),
        getGoals().catch(() => null),
      ]);
      setData(accounts);
      setRecent(
        [...curTxns.transactions, ...prevTxns.transactions]
          .sort((a, b) => `${b.date}#${b.id}`.localeCompare(`${a.date}#${a.id}`))
          .slice(0, 5),
      );
      setReviewCount(curTxns.reviewCount);
      setCategories(cats.categories);
      setBudget(bud);
      setNetWorth(nw);
      setGoals(gl?.goals ?? []);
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
          ? failed
              .map(
                (result) =>
                  `${result.institution ?? 'Bank'}: ${result.error ?? 'Refresh failed'}`,
              )
              .join('; ')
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
        <Loading label="Loading accounts…" />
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
        <ErrorState message={error || link.error || message} />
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

      <div className="home-grid">
        <div className="home-col">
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
                    {a.manual ? (
                      <span
                        style={{
                          width: 28,
                          height: 28,
                          borderRadius: 6,
                          background: 'var(--bg)',
                          color: 'var(--accent)',
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          flexShrink: 0,
                        }}
                      >
                        <Wallet size={16} />
                      </span>
                    ) : (
                      <Logo item={itemById.get(a.itemId)} />
                    )}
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
                        {a.manual
                          ? `Manual${
                              a.updatedAt
                                ? ` · updated ${new Date(a.updatedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`
                                : ''
                            }`
                          : `···${a.mask ?? '----'} | ${
                              itemById.get(a.itemId)?.institution ?? ''
                            }`}
                      </span>
                    </span>
                    {!a.manual &&
                      itemById.get(a.itemId)?.status !== 'ok' && (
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

      <div className="card home-late">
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
        </div>

        <div className="home-col">
          {netWorth && (
            <div className="home-side">
              <NetWorthCard netWorth={netWorth} onOpen={onOpenNetWorth} />
            </div>
          )}
          {budget && (
            <div className="home-side">
              <BudgetCard budget={budget} onOpen={onOpenBudgets} />
            </div>
          )}
          <div className="home-side">
            <GoalsCard goals={goals} onOpen={onOpenGoals} />
          </div>
        </div>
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

function BudgetCard({
  budget,
  onOpen,
}: {
  budget: BudgetsResponse;
  onOpen?: () => void;
}) {
  const t = budget.totals;
  const over = t.left != null && t.left < 0;
  const today = todayNY();
  const mtd =
    [...budget.days].reverse().find((d) => d.date <= today)?.cumulative ?? 0;
  const diff = budget.prevSpentMTD - mtd;

  return (
    <button
      className="card"
      onClick={onOpen}
      style={{
        display: 'block',
        width: '100%',
        textAlign: 'left',
        padding: 16,
      }}
    >
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'baseline',
        }}
      >
        <span style={{ fontWeight: 600, fontSize: 15 }}>Budget</span>
        {t.left != null && (
          <span
            style={{
              fontSize: 20,
              fontWeight: 700,
              color: over ? 'var(--warn)' : 'var(--good)',
            }}
          >
            {over
              ? `${formatMoney(-t.left, { cents: true })} over`
              : `${formatMoney(t.left, { cents: true })} left`}
          </span>
        )}
      </div>
      {t.limit > 0 ? (
        <>
          <div
            style={{
              height: 8,
              borderRadius: 4,
              background: 'var(--bg)',
              margin: '10px 0 6px',
              overflow: 'hidden',
            }}
          >
            <div
              style={{
                height: '100%',
                width: `${Math.min(100, (t.budgetSpent / t.limit) * 100)}%`,
                background: over ? 'var(--warn)' : 'var(--accent)',
                borderRadius: 4,
              }}
            />
          </div>
          <div
            className="muted"
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              fontSize: 12,
              marginBottom: 8,
            }}
          >
            <span>{formatMoney(t.budgetSpent, { cents: true })} spent</span>
            <span>{formatMoney(t.limit, { cents: true })} budget</span>
          </div>
        </>
      ) : (
        <p className="muted" style={{ margin: '8px 0', fontSize: 13 }}>
          No budget set yet — tap to add limits.
        </p>
      )}
      <SpendChart budget={budget} />
      <div
        className="muted"
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          fontSize: 12,
          marginTop: 4,
        }}
      >
        <span>
          {diff === 0
            ? 'Same as last month so far'
            : diff > 0
              ? `${formatMoney(diff, { cents: true })} less than last month`
              : `${formatMoney(-diff, { cents: true })} more than last month`}
        </span>
        {t.left != null && t.left > 0 && budget.daysLeft > 0 && (
          <span>
            ${Math.max(0, Math.round(t.left / 100 / budget.daysLeft))} a day
          </span>
        )}
      </div>
    </button>
  );
}

function NetWorthCard({
  netWorth,
  onOpen,
}: {
  netWorth: NetWorthResponse;
  onOpen?: () => void;
}) {
  const change = netWorth.change30.netWorth;
  const good = change == null ? null : change > 0;
  return (
    <button
      className="card"
      onClick={onOpen}
      style={{
        display: 'block',
        width: '100%',
        textAlign: 'left',
        padding: 16,
      }}
    >
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'baseline',
        }}
      >
        <span style={{ fontWeight: 600, fontSize: 15 }}>Net worth</span>
        <span
          style={{
            fontSize: 13,
            color:
              good == null ? 'var(--muted)' : good ? 'var(--good)' : 'var(--warn)',
          }}
        >
          {change == null
            ? '—'
            : `${change > 0 ? '+' : change < 0 ? '−' : ''}${formatMoney(Math.abs(change), { cents: true })} in 30 days`}
        </span>
      </div>
      <div style={{ fontSize: 30, fontWeight: 700, margin: '6px 0 8px' }}>
        {formatMoney(netWorth.totals.netWorth)}
      </div>
      <AreaChart
        values={netWorth.series.map((p) => p.netWorth)}
        height={72}
        ariaLabel="Net worth over the last 30 days"
        showYAxis
        yAxisFormat={formatCompactMoneyForAxis}
      />
      <div
        className="muted"
        style={{
          display: 'flex',
          justifyContent: 'flex-end',
          fontSize: 13,
          marginTop: 6,
          color: 'var(--accent)',
        }}
      >
        View net worth
      </div>
    </button>
  );
}

function GoalsCard({
  goals,
  onOpen,
}: {
  goals: Goal[];
  onOpen?: () => void;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // Default to the goal with the nearest target date.
  const selected = useMemo(() => {
    if (goals.length === 0) return null;
    if (selectedId && goals.some((g) => g.id === selectedId)) {
      return goals.find((g) => g.id === selectedId)!;
    }
    return [...goals].sort((a, b) =>
      a.targetDate.localeCompare(b.targetDate),
    )[0];
  }, [goals, selectedId]);

  const totalSaved = goals.reduce((t, g) => t + g.saved, 0);
  const totalTarget = goals.reduce((t, g) => t + g.target, 0);

  return (
    <div className="card" style={{ padding: 16 }}>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'baseline',
        }}
      >
        <span style={{ fontWeight: 600, fontSize: 15 }}>Goals</span>
        {selected && (
          <span
            style={{
              fontSize: 13,
              color: selected.onTrack ? 'var(--good)' : 'var(--warn)',
            }}
          >
            {selected.onTrack
              ? 'On track'
              : `${formatMoney(selected.behindBy, { cents: true })} behind plan`}
          </span>
        )}
      </div>

      {goals.length === 0 ? (
        <div style={{ marginTop: 10 }}>
          <p className="muted" style={{ margin: '0 0 10px', fontSize: 14 }}>
            No goals yet.
          </p>
          <button
            className="btn btn-secondary"
            style={{ minHeight: 40 }}
            onClick={onOpen}
          >
            Add a goal
          </button>
        </div>
      ) : (
        <>
          <div style={{ fontSize: 26, fontWeight: 700, margin: '8px 0 2px' }}>
            {formatMoney(totalSaved, { cents: true })}{' '}
            <span className="muted" style={{ fontSize: 14, fontWeight: 400 }}>
              of {formatMoney(totalTarget, { cents: true })}
            </span>
          </div>
          <div className="muted" style={{ fontSize: 12, marginBottom: 8 }}>
            saved across {goals.length} goal{goals.length === 1 ? '' : 's'}
          </div>

          {goals.length > 1 && (
            <div
              style={{
                display: 'flex',
                gap: 6,
                overflowX: 'auto',
                marginBottom: 8,
              }}
            >
              {goals.map((g) => (
                <button
                  key={g.id}
                  onClick={() => setSelectedId(g.id)}
                  style={{
                    flexShrink: 0,
                    padding: '6px 12px',
                    borderRadius: 999,
                    border: '1px solid var(--line)',
                    background:
                      selected?.id === g.id ? 'var(--accent)' : 'var(--surface)',
                    color:
                      selected?.id === g.id ? 'var(--bg)' : 'var(--text)',
                    fontSize: 13,
                    minHeight: 36,
                  }}
                >
                  {g.name}
                </button>
              ))}
            </div>
          )}

          {selected && (
            <>
              <GoalChart
                points={selected.series}
                target={selected.target}
                startDate={selected.startDate}
                targetDate={selected.targetDate}
                height={110}
              />
              <p className="muted" style={{ margin: '8px 0 0', fontSize: 13 }}>
                <strong style={{ color: 'var(--text)' }}>
                  {formatMoney(selected.toGo, { cents: true })}
                </strong>{' '}
                to go,{ ' '}
                {formatMoney(selected.neededPerMonth, { cents: true })} a
                month needed
              </p>
            </>
          )}

          <div
            className="muted"
            style={{
              display: 'flex',
              justifyContent: 'flex-end',
              fontSize: 13,
              marginTop: 8,
            }}
          >
            <button
              onClick={onOpen}
              style={{ color: 'var(--accent)', minHeight: 44 }}
            >
              View goals
            </button>
          </div>
        </>
      )}
    </div>
  );
}

function SpendChart({ budget }: { budget: BudgetsResponse }) {
  const today = todayNY();
  const days = budget.days.filter((d) => d.date <= today);
  if (days.length < 2) return null;
  const W = 320;
  const H = 56;
  const max = Math.max(
    ...days.map((d) => d.cumulative),
    budget.totals.limit || 0,
    1,
  );
  const pts = days
    .map((d, i) => {
      const x = (i / (days.length - 1)) * W;
      const y = H - (d.cumulative / max) * (H - 4) - 2;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  const budgetY =
    budget.totals.limit > 0
      ? H - (budget.totals.limit / max) * (H - 4) - 2
      : null;
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      preserveAspectRatio="none"
      style={{ width: '100%', height: H, display: 'block' }}
      aria-hidden
    >
      {budgetY != null && (
        <line
          x1="0"
          x2={W}
          y1={budgetY}
          y2={budgetY}
          stroke="var(--muted)"
          strokeWidth="1"
          strokeDasharray="4 4"
          opacity="0.6"
        />
      )}
      <polyline
        points={pts}
        fill="none"
        stroke="var(--accent)"
        strokeWidth="2"
        strokeLinejoin="round"
      />
      {(() => {
        const last = days[days.length - 1];
        const x = W;
        const y = H - (last.cumulative / max) * (H - 4) - 2;
        return <circle cx={x} cy={y} r="3" fill="var(--accent)" />;
      })()}
    </svg>
  );
}
