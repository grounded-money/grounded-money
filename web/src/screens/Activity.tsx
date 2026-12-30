import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { getAccounts, refreshBalances } from '../api/plaid';
import {
  createTransaction,
  getCategories,
  getTransactions,
} from '../api/transactions';
import { CategoryPicker } from '../components/CategoryPicker';
import { TxnDetail } from '../components/TxnDetail';
import { TxnRow } from '../components/TxnRow';
import { EmptyState, ErrorState, Loading } from '../components/States';
import {
  currentMonthNY,
  monthLabel,
  shiftMonth,
  txnDayLabel,
  todayNY,
} from '../utils/format';
import type {
  Account,
  Category,
  Transaction,
  TransactionsResponse,
} from '../types';

interface Filters {
  accountId: string;
  categoryId: string;
  pending: string;
  ignored: string;
}

const EMPTY_FILTERS: Filters = {
  accountId: '',
  categoryId: '',
  pending: '',
  ignored: '',
};

export function Activity({
  reviewOnly,
  onExitReview,
}: {
  reviewOnly?: boolean;
  onExitReview?: () => void;
}) {
  const [month, setMonth] = useState(currentMonthNY());
  const [q, setQ] = useState('');
  const [debouncedQ, setDebouncedQ] = useState('');
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS);
  const [data, setData] = useState<TransactionsResponse | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState('');
  const [error, setError] = useState('');
  const [detail, setDetail] = useState<Transaction | null>(null);
  const [filterOpen, setFilterOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [searchNonce, setSearchNonce] = useState(0);
  const debounce = useRef<ReturnType<typeof setTimeout>>();
  const searchGen = useRef(0);

  useEffect(() => {
    debounce.current = setTimeout(() => setDebouncedQ(q), 300);
    return () => clearTimeout(debounce.current);
  }, [q]);

  // A non-empty search looks across every month, newest first, in batches.
  const searching = debouncedQ.trim() !== '';

  const load = useCallback(async () => {
    try {
      const res = await getTransactions({
        month,
        accountId: filters.accountId || undefined,
        categoryId: filters.categoryId || undefined,
        pending: filters.pending || undefined,
        ignored: filters.ignored || undefined,
        review: reviewOnly ? '1' : undefined,
        limit: 500,
      });
      setData(res);
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : "Can't reach your data.");
    } finally {
      setLoading(false);
    }
  }, [month, filters, reviewOnly]);

  // Batched all-months search: ~3 month partitions per request, appending
  // results until every month with data has been read. Any change of focus
  // (new query, filters, month nav, unmount) cancels the loop.
  useEffect(() => {
    if (!searching) {
      load();
      return;
    }
    const gen = ++searchGen.current;
    let cancelled = false;
    const BATCH = 3;
    const acc: Transaction[] = [];
    const fetched = new Set<string>();
    let knownMonths: string[] | null = null;

    setLoading(true);
    setData(null);
    setLoadingMore(false);

    const params = {
      q: debouncedQ,
      accountId: filters.accountId || undefined,
      categoryId: filters.categoryId || undefined,
      pending: filters.pending || undefined,
      ignored: filters.ignored || undefined,
      review: reviewOnly ? '1' : undefined,
      limit: 1000,
    };

    (async () => {
      try {
        for (;;) {
          let batch: string[];
          if (knownMonths === null) {
            const cur = currentMonthNY();
            batch = [cur, shiftMonth(cur, -1), shiftMonth(cur, -2)];
          } else {
            const remaining = knownMonths.filter((m) => !fetched.has(m));
            if (remaining.length === 0) break;
            batch = remaining.slice(0, BATCH);
          }
          const res = await getTransactions({
            ...params,
            months: batch.join(','),
          });
          if (cancelled || searchGen.current !== gen) return;
          if (knownMonths === null) knownMonths = res.months ?? [];
          for (const m of batch) fetched.add(m);
          acc.push(...res.transactions);
          setData({
            transactions: [...acc],
            total: acc.length,
            reviewCount: res.reviewCount,
          });
          setLoading(false);
          setLoadingMore(true);
          await new Promise((r) => setTimeout(r, 200));
        }
      } catch (e) {
        if (!cancelled && searchGen.current === gen) {
          setError(e instanceof Error ? e.message : "Can't reach your data.");
        }
      } finally {
        if (!cancelled && searchGen.current === gen) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [searching, debouncedQ, filters, reviewOnly, searchNonce, load]);

  useEffect(() => {
    getCategories()
      .then((r) => setCategories(r.categories))
      .catch(() => {});
    getAccounts()
      .then((r) => setAccounts(r.accounts))
      .catch(() => {});
  }, []);

  // Refresh/add/delete reload whichever view is active: month list or the
  // batched search (bumping the nonce restarts the search loop).
  const reload = useCallback(() => {
    if (searching) setSearchNonce((n) => n + 1);
    else load();
  }, [searching, load]);

  const doRefresh = useCallback(async () => {
    setRefreshing(true);
    setRefreshError('');
    try {
      const res = await refreshBalances();
      reload();
      const failures = res.results.filter((result) => !result.ok);
      if (failures.length) {
        setRefreshError(
          failures
            .map(
              (result) =>
                `${result.institution ?? 'Bank'}: ${result.error ?? 'Refresh failed'}`,
            )
            .join('; '),
        );
      }
    } catch (e) {
      setRefreshError(e instanceof Error ? e.message : 'Refresh failed');
    } finally {
      setRefreshing(false);
    }
  }, [reload]);

  const categoryById = useMemo(() => {
    const m = new Map(categories.map((c) => [c.id, c]));
    return m;
  }, [categories]);

  const groups = useMemo(() => {
    const map = new Map<string, Transaction[]>();
    for (const t of data?.transactions ?? []) {
      const list = map.get(t.date) ?? [];
      list.push(t);
      map.set(t.date, list);
    }
    return [...map.entries()].sort((a, b) => b[0].localeCompare(a[0]));
  }, [data]);

  const activeFilterCount = Object.values(filters).filter(Boolean).length;
  const thisYear = todayNY().slice(0, 4);

  const onUpdated = useCallback(
    (updated: Transaction) => {
      setData((d) =>
        d
          ? {
              ...d,
              transactions: d.transactions
                .map((t) => (t.id === updated.id ? { ...t, ...updated } : t))
                // A date edit can move the txn out of the viewed month.
                .filter((t) => searching || t.month === month),
            }
          : d,
      );
      setDetail((cur) => (cur && cur.id === updated.id ? updated : cur));
    },
    [month, searching],
  );

  const onDeleted = useCallback(() => {
    setDetail(null);
    reload();
  }, [reload]);

  return (
    <section className="activity-page" aria-label="Activity">
      <div className="activity-head">
        <div className="month-nav">
          <button
            className="icon-btn"
            aria-label="Previous month"
            onClick={() => setMonth(shiftMonth(month, -1))}
            disabled={searching}
          >
            <ChevronLeft size={20} />
          </button>
          <span style={{ fontWeight: 600, minWidth: 140, textAlign: 'center' }}>
            {searching ? 'All months' : monthLabel(month)}
          </span>
          <button
            className="icon-btn"
            aria-label="Next month"
            onClick={() => setMonth(shiftMonth(month, 1))}
            disabled={searching || month >= currentMonthNY()}
          >
            <ChevronRight size={20} />
          </button>
        </div>
        <div style={{ display: 'flex', gap: 4 }}>
          <button
            className="icon-btn"
            aria-label="Refresh"
            onClick={doRefresh}
            disabled={refreshing}
          >
            <RefreshCw
              size={18}
              style={refreshing ? { animation: 'spin 1s linear infinite' } : undefined}
            />
          </button>
          <button
            className="icon-btn"
            aria-label="Add transaction"
            onClick={() => setAddOpen(true)}
            style={{ color: 'var(--accent)' }}
          >
            <Plus size={22} />
          </button>
        </div>
      </div>

      <div className="search-row">
        <Search size={16} className="muted" aria-hidden />
        <input
          type="search"
          placeholder="Search merchant, note or amount"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          aria-label="Search transactions"
        />
        <button
          className={`icon-btn${activeFilterCount ? ' filter-active' : ''}`}
          aria-label={`Filters${activeFilterCount ? ` (${activeFilterCount} active)` : ''}`}
          onClick={() => setFilterOpen(true)}
        >
          <SlidersHorizontal size={18} />
        </button>
      </div>

      <div className="activity-scroll">
        {reviewOnly && (
          <div
            className="card"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              marginBottom: 12,
              borderColor: 'var(--warn)',
            }}
          >
            <span style={{ flex: 1 }}>
              <span style={{ display: 'block', fontWeight: 600 }}>
                Review queue
              </span>
              <span className="muted" style={{ fontSize: 13 }}>
                {data?.reviewCount ?? data?.total ?? 0} to check — categorize
                each, or tap “Looks right” in the detail.
              </span>
            </span>
            {onExitReview && (
              <button
                className="btn btn-secondary"
                style={{ minHeight: 36, padding: '6px 12px', fontSize: 13 }}
                onClick={onExitReview}
              >
                Exit
              </button>
            )}
          </div>
        )}
        {error && <ErrorState message={error} />}
        {refreshError && <ErrorState message={refreshError} />}

        {loading ? (
          <Loading label="Loading transactions…" />
        ) : groups.length === 0 ? (
          <EmptyState
            title={
              q || activeFilterCount
                ? 'No transactions match'
                : 'No transactions yet'
            }
          >
            {q || activeFilterCount
              ? 'Try a different search or clear the filters.'
              : 'They appear here after the first sync — or tap + to add one.'}
          </EmptyState>
        ) : (
          groups.map(([date, txns]) => (
            <div key={date} className="txn-day">
              <div className="txn-day-label muted">
                {txnDayLabel(date)}
                {date.slice(0, 4) !== thisYear && `, ${date.slice(0, 4)}`}
              </div>
              <div className="card txn-list">
                {txns.map((t) => (
                  <TxnRow
                    key={t.id}
                    txn={t}
                    category={categoryById.get(t.categoryId)}
                    onClick={() => setDetail(t)}
                  />
                ))}
              </div>
            </div>
          ))
        )}

        {searching && loadingMore && (
          <p
            className="muted"
            style={{
              fontSize: 13,
              textAlign: 'center',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 6,
            }}
          >
            <RefreshCw
              size={13}
              style={{ animation: 'spin 1s linear infinite' }}
            />
            Loading older months…
          </p>
        )}
        {searching && !loadingMore && !loading && (data?.transactions.length ?? 0) > 0 && (
          <p className="muted" style={{ fontSize: 13, textAlign: 'center' }}>
            All months searched · {data!.transactions.length} result
            {data!.transactions.length === 1 ? '' : 's'}
          </p>
        )}
        {data && data.total > (data.transactions.length ?? 0) && (
          <p className="muted" style={{ fontSize: 13, textAlign: 'center' }}>
            Showing newest {data.transactions.length} of {data.total}
          </p>
        )}
      </div>

      {detail && (
        <TxnDetail
          txn={detail}
          categories={categories}
          reviewMode={reviewOnly}
          onClose={() => setDetail(null)}
          onUpdated={onUpdated}
          onDeleted={onDeleted}
        />
      )}

      {filterOpen && (
        <FilterSheet
          filters={filters}
          accounts={accounts}
          categories={categories}
          onChange={setFilters}
          onClose={() => setFilterOpen(false)}
        />
      )}

      {addOpen && (
        <AddTxnSheet
          categories={categories}
          accounts={accounts}
          onClose={() => setAddOpen(false)}
          onAdded={() => {
            setAddOpen(false);
            reload();
          }}
        />
      )}
    </section>
  );
}

function Sheet({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="sheet-backdrop" onClick={onClose} role="presentation">
      <div
        className="sheet"
        role="dialog"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sheet-head" style={{ background: 'var(--surface)' }}>
          <div style={{ fontSize: 18, fontWeight: 600, flex: 1 }}>{title}</div>
          <button className="icon-btn" aria-label="Close" onClick={onClose}>
            <X size={22} />
          </button>
        </div>
        <div className="sheet-body">{children}</div>
      </div>
    </div>
  );
}

function FilterSheet({
  filters,
  accounts,
  categories,
  onChange,
  onClose,
}: {
  filters: Filters;
  accounts: Account[];
  categories: Category[];
  onChange: (f: Filters) => void;
  onClose: () => void;
}) {
  const set = (k: keyof Filters, v: string) =>
    onChange({ ...filters, [k]: v });
  return (
    <Sheet title="Filters" onClose={onClose}>
      <div className="field">
        <label htmlFor="f-account">Account</label>
        <select
          id="f-account"
          value={filters.accountId}
          onChange={(e) => set('accountId', e.target.value)}
        >
          <option value="">All accounts</option>
          {accounts.map((a) => (
            <option key={a.SK} value={a.SK}>
              {a.nickname} ···{a.mask ?? '----'}
            </option>
          ))}
        </select>
      </div>
      <div className="field">
        <label htmlFor="f-category">Category</label>
        <select
          id="f-category"
          value={filters.categoryId}
          onChange={(e) => set('categoryId', e.target.value)}
        >
          <option value="">All categories</option>
          {[...categories]
            .sort((a, b) => a.name.localeCompare(b.name))
            .map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </div>
      <div className="field">
        <label htmlFor="f-pending">Pending</label>
        <select
          id="f-pending"
          value={filters.pending}
          onChange={(e) => set('pending', e.target.value)}
        >
          <option value="">Any</option>
          <option value="1">Pending only</option>
          <option value="0">Posted only</option>
        </select>
      </div>
      <div className="field">
        <label htmlFor="f-ignored">Ignored</label>
        <select
          id="f-ignored"
          value={filters.ignored}
          onChange={(e) => set('ignored', e.target.value)}
        >
          <option value="">Any</option>
          <option value="1">Ignored only</option>
          <option value="budget">Ignored from budgets</option>
          <option value="everything">Ignored from everything</option>
        </select>
      </div>
      <button
        className="btn btn-secondary"
        onClick={() => onChange(EMPTY_FILTERS)}
      >
        Clear filters
      </button>
    </Sheet>
  );
}

function AddTxnSheet({
  categories,
  accounts,
  onClose,
  onAdded,
}: {
  categories: Category[];
  accounts: Account[];
  onClose: () => void;
  onAdded: () => void;
}) {
  const [name, setName] = useState('');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(todayNY());
  const [categoryId, setCategoryId] = useState('uncategorized');
  const [accountId, setAccountId] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    const dollars = parseFloat(amount);
    if (!name.trim()) return setError('Name is required');
    if (!Number.isFinite(dollars) || dollars === 0) {
      return setError('Enter an amount');
    }
    setSaving(true);
    setError('');
    try {
      // Positive = money out; a negative entry records money in.
      await createTransaction({
        name: name.trim(),
        amount: dollars,
        date,
        categoryId,
        accountId: accountId || null,
        note: note || undefined,
      });
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
      onAdded();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save');
      setSaving(false);
    }
  };

  return (
    <Sheet title="Add transaction" onClose={onClose}>
      <div className="field">
        <label htmlFor="a-name">Name</label>
        <input
          id="a-name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Coffee with Sam"
        />
      </div>
      <div className="field">
        <label htmlFor="a-amount">Amount</label>
        <input
          id="a-amount"
          inputMode="decimal"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          placeholder="0.00"
        />
      </div>
      <div className="field">
        <label htmlFor="a-date">Date</label>
        <input
          id="a-date"
          type="date"
          value={date}
          onChange={(e) => setDate(e.target.value)}
        />
      </div>
      <div className="field">
        <label htmlFor="a-category">Category</label>
        <CategoryPicker
          id="a-category"
          categories={categories}
          value={categoryId}
          onChange={setCategoryId}
        />
      </div>
      <div className="field">
        <label htmlFor="a-account">Account</label>
        <select
          id="a-account"
          value={accountId}
          onChange={(e) => setAccountId(e.target.value)}
        >
          <option value="">Cash / off-book</option>
          {accounts.map((a) => (
            <option key={a.SK} value={a.SK}>
              {a.nickname} ···{a.mask ?? '----'}
            </option>
          ))}
        </select>
      </div>
      <div className="field">
        <label htmlFor="a-note">Note</label>
        <input
          id="a-note"
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </div>
      {error && <p className="error">{error}</p>}
      <button className="btn" onClick={submit} disabled={saving}>
        {saving ? 'Saving…' : 'Add transaction'}
      </button>
    </Sheet>
  );
}
