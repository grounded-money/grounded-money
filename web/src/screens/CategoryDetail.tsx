import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  RefreshCw,
  Star,
} from 'lucide-react';
import {
  createWatchlist,
  deleteWatchlist,
  getCategoryDetail,
  getWatchlists,
  type CategoryHistoryMonths,
  type CategoryDetailResponse,
  type CategorySpend,
  type SpendPeriodStat,
  type SpendingResponse,
} from '../api/spending';
import { getCategories } from '../api/transactions';
import { ManageBudget } from './Budgets';
import { BarChart } from '../components/charts';
import { CategoryIcon } from '../components/CategoryIcon';
import { TxnDetail } from '../components/TxnDetail';
import { TxnRow } from '../components/TxnRow';
import { ErrorState, Loading } from '../components/States';
import { formatMoney, monthLabel, currentMonthNY } from '../utils/format';
import type { Category, Transaction } from '../types';

const money = (cents: number) => formatMoney(cents, { cents: true });

type SortMode = 'newest' | 'oldest' | 'largest';
type CategoryDetailTarget = Pick<
  CategorySpend,
  'categoryId' | 'name' | 'icon' | 'color'
>;

export function CategoryDetail({
  category,
  categories,
  period,
  periods,
  onBack,
  onChanged,
}: {
  category: CategoryDetailTarget;
  categories: Category[];
  period: SpendingResponse['period'];
  periods: SpendPeriodStat[];
  onBack: () => void;
  onChanged?: () => void;
}) {
  const [data, setData] = useState<CategoryDetailResponse | null>(null);
  const [historyMonths, setHistoryMonths] = useState<CategoryHistoryMonths>(1);
  const [selKey, setSelKey] = useState(period.key);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [sort, setSort] = useState<SortMode>('newest');
  const [watching, setWatching] = useState(false);
  const [watchId, setWatchId] = useState<string | null>(null);
  const [editingBudget, setEditingBudget] = useState(false);
  const [detail, setDetail] = useState<Transaction | null>(null);
  const [cats, setCats] = useState<Category[]>(categories);
  const requestId = useRef(0);

  const sel = periods.find((p) => p.key === selKey) ?? period;
  const selIndex = periods.findIndex((p) => p.key === sel.key);

  const load = useCallback(async () => {
    const currentRequest = ++requestId.current;
    setLoading(true);
    setError('');
    try {
      const [d, w] = await Promise.all([
        getCategoryDetail(category.categoryId, historyMonths, {
          start: sel.start,
          end: sel.end,
        }),
        getWatchlists().catch(() => ({ watchlists: [] })),
      ]);
      if (currentRequest !== requestId.current) return;
      setData(d);
      setWatching(d.watching);
      const wItem = w.watchlists.find(
        (x) => x.type === 'category' && x.value === category.categoryId,
      );
      setWatchId(wItem?.id ?? null);
    } catch (e) {
      if (currentRequest === requestId.current) {
        setError(e instanceof Error ? e.message : "Can't load category");
      }
    } finally {
      if (currentRequest === requestId.current) setLoading(false);
    }
  }, [category.categoryId, historyMonths, sel.start, sel.end]);

  useEffect(() => {
    load();
    if (categories.length === 0) {
      getCategories()
        .then((c) => setCats(c.categories))
        .catch(() => {});
    }
  }, [load, categories.length]);

  const catById = useMemo(
    () => new Map(cats.map((c) => [c.id, c] as const)),
    [cats],
  );

  const sorted = useMemo(() => {
    const txns = [...(data?.transactions ?? [])];
    if (sort === 'oldest') txns.reverse();
    else if (sort === 'largest')
      txns.sort((a, b) => b.categoryAmount - a.categoryAmount);
    return txns;
  }, [data, sort]);

  const toggleWatch = async () => {
    try {
      if (watching && watchId) {
        await deleteWatchlist(watchId);
        setWatching(false);
        setWatchId(null);
      } else {
        const w = await createWatchlist({
          type: 'category',
          value: category.categoryId,
        });
        setWatching(true);
        setWatchId(w.id);
      }
    } catch {
      // star is best-effort
    }
  };

  const exportCsv = () => {
    if (!data) return;
    const header = 'Date,Name,Amount,Category';
    const rows = data.transactions.map((t) =>
      [
        t.date,
        `"${(t.customName || t.name || '').replace(/"/g, '""')}"`,
        (t.categoryAmount / 100).toFixed(2),
        `"${category.name}"`,
      ].join(','),
    );
    const blob = new Blob([[header, ...rows].join('\n')], {
      type: 'text/csv',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${category.name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}-transactions.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const months = data?.months ?? [];
  const labels = months.map((m) =>
    new Date(`${m.month}-01T00:00:00Z`).toLocaleDateString('en-US', {
      month: 'short',
      timeZone: 'UTC',
    }),
  );
  const budget = data?.budget;
  const ringPct =
    budget?.limit && budget.limit > 0
      ? Math.min(1, budget.budgetSpent / budget.limit)
      : 0;

  // Label for the window the backend actually returned: the selected period
  // plus up to `historyMonths` months of history, whichever reaches further.
  const windowLabel = (() => {
    if (months.length === 0) return '';
    if (months.length === 1) return monthLabel(months[0].month);
    const first = months[0].month;
    const last = months[months.length - 1].month;
    const short = (m: string) =>
      new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-US', {
        month: 'short',
        timeZone: 'UTC',
      });
    return first.slice(0, 4) === last.slice(0, 4)
      ? `${short(first)} – ${short(last)} ${last.slice(0, 4)}`
      : `${short(first)} ${first.slice(0, 4)} – ${short(last)} ${last.slice(0, 4)}`;
  })();
  const canPrev = selIndex > 0;
  const canNext = selIndex >= 0 && selIndex < periods.length - 1;
  const budgetEditMonth = months.length === 1 ? months[0].month : null;

  return (
    <section aria-label={category.name}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          marginBottom: 12,
        }}
      >
        <button className="icon-btn" aria-label="Back" onClick={onBack}>
          <ChevronLeft size={22} />
        </button>
        <CategoryIcon icon={category.icon} color={category.color} size={34} />
        <h2 style={{ margin: 0, fontSize: 18, flex: 1 }}>{category.name}</h2>
        <button
          className="icon-btn"
          aria-label={watching ? 'Remove from watch list' : 'Add to watch list'}
          aria-pressed={watching}
          onClick={toggleWatch}
          style={{ color: watching ? 'var(--accent)' : 'var(--muted)' }}
        >
          <Star size={20} fill={watching ? 'currentColor' : 'none'} />
        </button>
      </div>

      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 4,
          margin: '-4px 0 12px',
        }}
      >
        <button
          className="icon-btn"
          aria-label="Previous period"
          disabled={!canPrev}
          onClick={() => setSelKey(periods[selIndex - 1].key)}
        >
          <ChevronLeft size={18} />
        </button>
        <span className="muted" style={{ fontSize: 13, minWidth: 90, textAlign: 'center' }}>
          {sel.label}
        </span>
        <button
          className="icon-btn"
          aria-label="Next period"
          disabled={!canNext}
          onClick={() => setSelKey(periods[selIndex + 1].key)}
        >
          <ChevronRight size={18} />
        </button>
      </div>

      {error && <ErrorState message={error} />}
      {!data && loading && !error && <Loading />}

      {data && (
        <>
          <div className="card" style={{ marginBottom: 12 }} aria-busy={loading}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
                marginBottom: 8,
              }}
            >
              <h3 style={{ margin: 0, fontSize: 15 }}>
                Monthly totals · {windowLabel}
              </h3>
              {loading && <UpdatingIndicator />}
            </div>
            <div className="segmented" role="tablist" aria-label="History range">
              {([1, 3, 6, 12] as const).map((months) => (
                <button
                  key={months}
                  role="tab"
                  aria-selected={historyMonths === months}
                  className={historyMonths === months ? 'active' : ''}
                  onClick={() => setHistoryMonths(months)}
                >
                  {months} mo
                </button>
              ))}
            </div>
            {months.every((m) => m.spent === 0) ? (
              <p className="muted" style={{ margin: '8px 0 0', fontSize: 13 }}>
                No transactions in {windowLabel}.
              </p>
            ) : (
              <BarChart
                values={months.map((m) => m.spent)}
                labels={labels}
              />
            )}
          </div>

          {budget && (
            <div className="card" style={{ marginBottom: 12 }}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 14,
                }}
              >
                <BudgetRing pct={ringPct} over={(budget.left ?? 0) < 0} />
                <div style={{ flex: 1 }}>
                  <div style={{ fontWeight: 600 }}>
                    {budget.left == null
                      ? 'No budget set'
                      : budget.left < 0
                        ? `${money(-budget.left)} over`
                        : `${money(budget.left)} left to spend`}
                  </div>
                  <div className="muted" style={{ fontSize: 13 }}>
                    {budget.limit != null
                      ? `${money(budget.budgetSpent)} of ${money(budget.limit)} · ${windowLabel}`
                      : 'Set a limit in Budgets'}
                  </div>
                  {budgetEditMonth && (
                    <button
                      className="btn btn-secondary"
                      style={{
                        minHeight: 36,
                        padding: '6px 12px',
                        fontSize: 14,
                        marginTop: 8,
                      }}
                      onClick={() => setEditingBudget(true)}
                    >
                      Edit budget
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          <div
            className="card"
            style={{ marginBottom: 12, paddingBottom: 0 }}
            aria-busy={loading}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                marginBottom: 4,
              }}
            >
              <div>
                <h3 style={{ margin: 0, fontSize: 15 }}>
                  Transactions · {data.transactions.length}
                </h3>
                <span className="muted" style={{ fontSize: 11 }}>
                  {windowLabel}
                </span>
              </div>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                {loading && <UpdatingIndicator />}
                <div className="segmented" role="tablist" aria-label="Sort">
                  {(
                    [
                      ['newest', 'Newest'],
                      ['oldest', 'Oldest'],
                      ['largest', 'Largest'],
                    ] as [SortMode, string][]
                  ).map(([k, label]) => (
                    <button
                      key={k}
                      role="tab"
                      aria-selected={sort === k}
                      className={sort === k ? 'active' : ''}
                      onClick={() => setSort(k)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <button
                  className="icon-btn"
                  aria-label="Export CSV"
                  onClick={exportCsv}
                  title="Export CSV"
                >
                  <Download size={18} />
                </button>
              </div>
            </div>
            {sorted.length === 0 && (
              <p className="muted" style={{ fontSize: 13 }}>
                No transactions in this category.
              </p>
            )}
            {sorted.map((t) => (
              <TxnRow
                key={t.id}
                txn={t}
                category={catById.get(t.categoryId)}
                onClick={() => setDetail(t)}
              />
            ))}
            <div
              style={{
                position: 'sticky',
                bottom: -20,
                margin: '8px -20px -20px',
                padding: '10px 20px',
                background: 'var(--surface)',
                borderTop: '1px solid var(--line)',
                borderRadius: '0 0 14px 14px',
                display: 'flex',
                justifyContent: 'space-between',
                fontWeight: 700,
              }}
            >
              <span>Total</span>
              <span>{money(data.total)}</span>
            </div>
          </div>
        </>
      )}

      {editingBudget && (
        <ManageBudget
          month={budgetEditMonth ?? currentMonthNY()}
          onClose={() => setEditingBudget(false)}
          onSaved={() => {
            setEditingBudget(false);
            load();
            onChanged?.();
          }}
        />
      )}
      {detail && (
        <TxnDetail
          txn={detail}
          categories={cats}
          onClose={() => setDetail(null)}
          onUpdated={(u) => {
            setDetail(u);
            load();
            onChanged?.();
          }}
          onDeleted={() => {
            setDetail(null);
            load();
            onChanged?.();
          }}
        />
      )}
    </section>
  );
}

function BudgetRing({ pct, over }: { pct: number; over: boolean }) {
  const size = 64;
  const stroke = 8;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const color = over ? 'var(--warn)' : 'var(--accent)';
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden>
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke="var(--bg)"
        strokeWidth={stroke}
      />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke={color}
        strokeWidth={stroke}
        strokeLinecap="round"
        strokeDasharray={`${Math.min(1, pct) * c} ${c}`}
        transform={`rotate(-90 ${size / 2} ${size / 2})`}
      />
      <text
        x="50%"
        y="50%"
        dominantBaseline="central"
        textAnchor="middle"
        fontSize={13}
        fontWeight={700}
        fill="var(--text)"
      >
        {Math.round(pct * 100)}%
      </text>
    </svg>
  );
}

function UpdatingIndicator() {
  return (
    <span
      className="muted"
      role="status"
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 4,
        fontSize: 12,
        whiteSpace: 'nowrap',
      }}
    >
      <RefreshCw size={13} style={{ animation: 'spin 1s linear infinite' }} />
      Updating
    </span>
  );
}

