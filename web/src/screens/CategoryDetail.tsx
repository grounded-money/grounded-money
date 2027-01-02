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
  type CategoryDetailResponse,
  type CategorySeriesPoint,
  type CategorySpend,
  type CategoryUnits,
  type SpendRange,
} from '../api/spending';
import { getCategories } from '../api/transactions';
import { ManageBudget } from './Budgets';
import { BarChart } from '../components/charts';
import { CategoryIcon } from '../components/CategoryIcon';
import { TxnDetail } from '../components/TxnDetail';
import { TxnRow } from '../components/TxnRow';
import { ErrorState, Loading } from '../components/States';
import { formatMoney } from '../utils/format';
import type { Category, Transaction } from '../types';

const money = (cents: number) => formatMoney(cents, { cents: true });

type SortMode = 'newest' | 'oldest' | 'largest';
type CategoryDetailTarget = Pick<
  CategorySpend,
  'categoryId' | 'name' | 'icon' | 'color'
>;

const RANGES: { key: SpendRange; label: string; unit: string; totals: string }[] = [
  { key: 'week', label: 'Week', unit: 'wk', totals: 'Weekly' },
  { key: 'month', label: 'Month', unit: 'mo', totals: 'Monthly' },
  { key: 'quarter', label: 'Quarter', unit: 'qtr', totals: 'Quarterly' },
  { key: 'year', label: 'Year', unit: 'yr', totals: 'Yearly' },
];
const UNITS: CategoryUnits[] = [1, 2, 3, 4];

function fmtDate(d: string) {
  return new Date(`${d}T00:00:00Z`).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

/** Compact bar label for a series point, sized to the range granularity. */
function seriesLabel(range: SpendRange, p: CategorySeriesPoint): string {
  if (range === 'week') {
    return new Date(`${p.start}T00:00:00Z`).toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      timeZone: 'UTC',
    });
  }
  if (range === 'month') {
    return new Date(`${p.start}T00:00:00Z`).toLocaleDateString('en-US', {
      month: 'short',
      timeZone: 'UTC',
    });
  }
  if (range === 'quarter') return `Q${p.key.split('-Q')[1]}`;
  return p.key;
}

export function CategoryDetail({
  category,
  categories,
  initialRange,
  initialPeriod,
  onBack,
  onChanged,
}: {
  category: CategoryDetailTarget;
  categories: Category[];
  initialRange: SpendRange;
  initialPeriod?: string;
  onBack: () => void;
  onChanged?: () => void;
}) {
  const [data, setData] = useState<CategoryDetailResponse | null>(null);
  const [range, setRange] = useState<SpendRange>(initialRange);
  const [periodKey, setPeriodKey] = useState<string | undefined>(initialPeriod);
  const [units, setUnits] = useState<CategoryUnits>(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [sort, setSort] = useState<SortMode>('newest');
  const [watching, setWatching] = useState(false);
  const [watchId, setWatchId] = useState<string | null>(null);
  const [editingBudget, setEditingBudget] = useState(false);
  const [detail, setDetail] = useState<Transaction | null>(null);
  const [cats, setCats] = useState<Category[]>(categories);
  const requestId = useRef(0);

  const load = useCallback(async () => {
    const currentRequest = ++requestId.current;
    setLoading(true);
    setError('');
    try {
      const [d, w] = await Promise.all([
        getCategoryDetail(category.categoryId, {
          range,
          period: periodKey,
          units,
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
  }, [category.categoryId, range, periodKey, units]);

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

  const series = data?.series ?? [];
  // Period nav only reflects the current range; while a range switch is
  // loading, `data` still describes the previous range.
  const inRange = data?.range === range;
  const period = inRange ? data?.period : undefined;
  const periods = inRange ? (data?.periods ?? []) : [];
  const periodIndex = period ? periods.findIndex((p) => p.key === period.key) : -1;
  const rangeMeta = RANGES.find((r) => r.key === range) ?? RANGES[1];

  // Label for the whole window: the period itself when it stands alone,
  // otherwise the covered date range.
  const windowLabel = (() => {
    if (series.length === 0) return '';
    if (series.length === 1) return series[0].label;
    return `${fmtDate(series[0].start)} – ${fmtDate(series[series.length - 1].end)}`;
  })();
  const budget = data?.budget;
  const ringPct =
    budget?.limit && budget.limit > 0
      ? Math.min(1, budget.budgetSpent / budget.limit)
      : 0;
  // Budget editing is monthly-only: offer it when the window is exactly one
  // calendar month (month range, 1 unit).
  const budgetEditMonth =
    range === 'month' && units === 1 ? period?.key : null;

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

      <div className="segmented" role="tablist" aria-label="Range" style={{ marginBottom: 8 }}>
        {RANGES.map((r) => (
          <button
            key={r.key}
            role="tab"
            aria-selected={range === r.key}
            className={range === r.key ? 'active' : ''}
            onClick={() => {
              setRange(r.key);
              setPeriodKey(undefined);
            }}
          >
            {r.label}
          </button>
        ))}
      </div>

      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 4,
          marginBottom: 12,
        }}
      >
        <button
          className="icon-btn"
          aria-label="Previous period"
          disabled={periodIndex <= 0}
          onClick={() => setPeriodKey(periods[periodIndex - 1].key)}
        >
          <ChevronLeft size={18} />
        </button>
        <span
          className="muted"
          style={{ fontSize: 13, minWidth: 110, textAlign: 'center' }}
        >
          {period?.label ?? ''}
        </span>
        <button
          className="icon-btn"
          aria-label="Next period"
          disabled={periodIndex < 0 || periodIndex >= periods.length - 1}
          onClick={() => setPeriodKey(periods[periodIndex + 1].key)}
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
                {rangeMeta.totals.toLowerCase()} totals · {windowLabel}
              </h3>
              {loading && <UpdatingIndicator />}
            </div>
            <div className="segmented" role="tablist" aria-label="History range">
              {UNITS.map((u) => (
                <button
                  key={u}
                  role="tab"
                  aria-selected={units === u}
                  className={units === u ? 'active' : ''}
                  onClick={() => setUnits(u)}
                >
                  {u} {rangeMeta.unit}
                </button>
              ))}
            </div>
            {series.every((p) => p.spent === 0) ? (
              <p className="muted" style={{ margin: '8px 0 0', fontSize: 13 }}>
                No transactions in {windowLabel}.
              </p>
            ) : (
              <BarChart
                values={series.map((p) => p.spent)}
                labels={series.map((p) => seriesLabel(range, p))}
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

      {editingBudget && budgetEditMonth && (
        <ManageBudget
          month={budgetEditMonth}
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
