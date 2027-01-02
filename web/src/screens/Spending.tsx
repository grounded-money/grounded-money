import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDownLeft, ChevronRight, RefreshCw } from 'lucide-react';
import {
  getSpending,
  type CategorySpend,
  type SpendRange,
  type SpendingResponse,
  type TagSpend,
} from '../api/spending';
import { getBudgets, type BudgetsResponse } from '../api/budgets';
import { getCategories, updateTransaction } from '../api/transactions';
import { CategoryIcon } from '../components/CategoryIcon';
import { CategoryPicker } from '../components/CategoryPicker';
import { Donut, MiniPair, type DonutSegment } from '../components/charts';
import { Sheet } from '../components/Sheet';
import { TxnDetail } from '../components/TxnDetail';
import { TxnRow } from '../components/TxnRow';
import { ErrorState, Loading } from '../components/States';
import { CategoryDetail } from './CategoryDetail';
import {
  formatMoney,
  monthLabel,
  daysInMonth,
  shiftMonth,
} from '../utils/format';
import type { Category, Transaction } from '../types';

const RANGES: { key: SpendRange; label: string }[] = [
  { key: 'week', label: 'Week' },
  { key: 'month', label: 'Month' },
  { key: 'quarter', label: 'Quarter' },
  { key: 'year', label: 'Year' },
];

const money = (cents: number) => formatMoney(cents, { cents: true });
type CategoryDetailTarget = Pick<
  CategorySpend,
  'categoryId' | 'name' | 'icon' | 'color'
>;
type CategoryDetailState = {
  category: CategoryDetailTarget;
  rootViewResetToken?: number;
  range: SpendRange;
  periodKey?: string;
};

interface PeriodBudget {
  limit: number;
  spent: number;
  left: number | null;
  daysLeft: number;
}

function monthKeyOf(date: string) {
  return date.slice(0, 7);
}

function monthsBetween(startMonth: string, endMonth: string): string[] {
  const out: string[] = [];
  for (let m = startMonth; m <= endMonth; m = shiftMonth(m, 1)) out.push(m);
  return out;
}

/** Calendar months a period spans. Quarter/year keys give the natural span
 * even when the current period is truncated at today; week/month use the
 * actual start/end dates so current periods only count elapsed days. */
function periodMonths(
  range: SpendRange,
  period: { key: string; start: string; end: string },
): string[] {
  if (range === 'quarter') {
    const [y, q] = period.key.split('-Q').map(Number);
    const m0 = (q - 1) * 3 + 1;
    return [0, 1, 2].map(
      (i) =>
        `${y}-${String(m0 + i).padStart(2, '0')}`,
    );
  }
  if (range === 'year') {
    return Array.from(
      { length: 12 },
      (_, i) => `${period.key}-${String(i + 1).padStart(2, '0')}`,
    );
  }
  return monthsBetween(monthKeyOf(period.start), monthKeyOf(period.end));
}

/** Days of [start, end] that fall inside calendar month `month`. */
function overlapDays(month: string, start: string, end: string): number {
  const monthStart = `${month}-01`;
  const dim = daysInMonth(month);
  const monthEnd = `${month}-${String(dim).padStart(2, '0')}`;
  const s = start > monthStart ? start : monthStart;
  const e = end < monthEnd ? end : monthEnd;
  if (s > e) return 0;
  return (
    Math.round(
      (Date.parse(`${e}T00:00:00Z`) - Date.parse(`${s}T00:00:00Z`)) / 86400000,
    ) + 1
  );
}

export function Spending({
  onOpenBudgets,
  rootViewResetToken,
}: {
  onOpenBudgets?: () => void;
  rootViewResetToken?: number;
}) {
  const [range, setRange] = useState<SpendRange>('month');
  const [includeBills, setIncludeBills] = useState(true);
  const [periodKey, setPeriodKey] = useState<string | undefined>();
  const [data, setData] = useState<SpendingResponse | null>(null);
  const [budgetMonths, setBudgetMonths] = useState<
    Record<string, BudgetsResponse | null>
  >({});
  const [weekSpend, setWeekSpend] = useState<{
    periodKey: string;
    total: number;
  } | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState(true);
  const [billUpdating, setBillUpdating] = useState(false);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<'categories' | 'tags'>('categories');
  const [showAll, setShowAll] = useState(false);
  const [showAllLarge, setShowAllLarge] = useState(false);
  const [showSplit, setShowSplit] = useState(false);
  const [detail, setDetail] = useState<CategoryDetailState | null>(null);
  const [txnDetail, setTxnDetail] = useState<Transaction | null>(null);
  const [catForTxn, setCatForTxn] = useState<Transaction | null>(null);
  const requestId = useRef(0);
  const previousQuery = useRef({ range, includeBills, periodKey });
  const periodPickerRef = useRef<HTMLDivElement>(null);
  const activeDetail =
    detail && detail.rootViewResetToken === rootViewResetToken
      ? detail
      : null;

  const load = useCallback(async (billsChanged = false) => {
    const currentRequest = ++requestId.current;
    setLoading(true);
    setBillUpdating(billsChanged);
    setError('');
    try {
      const s = await getSpending(range, includeBills, periodKey);
      if (currentRequest !== requestId.current) return;
      setData(s);
    } catch (e) {
      if (currentRequest === requestId.current) {
        setError(e instanceof Error ? e.message : "Can't reach your data.");
      }
    } finally {
      if (currentRequest === requestId.current) {
        setLoading(false);
        setBillUpdating(false);
      }
    }
  }, [range, includeBills, periodKey]);

  const loadMeta = useCallback(async () => {
    const c = await getCategories().catch(() => ({ categories: [] }));
    setCategories(c.categories);
  }, []);

  const refresh = useCallback(async () => {
    setBudgetMonths({});
    setWeekSpend(null);
    await Promise.all([load(), loadMeta()]);
  }, [load, loadMeta]);

  useEffect(() => {
    const previous = previousQuery.current;
    const billsChanged =
      previous.range === range &&
      previous.periodKey === periodKey &&
      previous.includeBills !== includeBills;
    previousQuery.current = { range, includeBills, periodKey };
    load(billsChanged);
  }, [load]);

  useEffect(() => {
    loadMeta();
  }, [loadMeta]);

  useEffect(() => {
    if (!activeDetail && data?.range === range && periodPickerRef.current) {
      periodPickerRef.current.scrollLeft = periodPickerRef.current.scrollWidth;
    }
  }, [data?.range, range, activeDetail]);

  // Budget status for the selected period. Months are fetched lazily and
  // cached; week periods also need a bills-included spend total since the
  // breakdown respects the "Include bills" toggle.
  const periodKeyForBudget = data ? `${data.range}|${data.period.key}` : '';
  useEffect(() => {
    if (!data?.period) return;
    const months = periodMonths(data.range, data.period);
    const missing = months.filter((m) => !(m in budgetMonths));
    if (missing.length > 0) {
      let cancelled = false;
      Promise.all(missing.map((m) => getBudgets(m).catch(() => null))).then(
        (rs) => {
          if (cancelled) return;
          setBudgetMonths((prev) => {
            const next = { ...prev };
            missing.forEach((m, i) => {
              next[m] = rs[i];
            });
            return next;
          });
        },
      );
      return () => {
        cancelled = true;
      };
    }
    if (
      data.range === 'week' &&
      weekSpend?.periodKey !== data.period.key
    ) {
      let cancelled = false;
      getSpending('week', true, data.period.key)
        .then((s) => {
          if (!cancelled) {
            setWeekSpend({ periodKey: data.period.key, total: s.summary.totalSpent });
          }
        })
        .catch(() => {});
      return () => {
        cancelled = true;
      };
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [periodKeyForBudget, budgetMonths, weekSpend]);

  const periodBudget = useMemo<PeriodBudget | null>(() => {
    if (!data?.period) return null;
    const months = periodMonths(data.range, data.period);
    const bs = months.map((m) => budgetMonths[m]);
    if (bs.some((b) => b == null)) return null;
    if (data.range === 'month') {
      const b = bs[0] as BudgetsResponse;
      return {
        limit: b.totals.limit,
        spent: b.totals.budgetSpent,
        left: b.totals.left,
        daysLeft: b.daysLeft,
      };
    }
    if (data.range === 'week') {
      if (weekSpend?.periodKey !== data.period.key) return null;
      let limit = 0;
      let anyLimit = false;
      months.forEach((m, i) => {
        const b = bs[i] as BudgetsResponse;
        const frac =
          overlapDays(m, data.period.start, data.period.end) / daysInMonth(m);
        limit += b.totals.limit * frac;
        if (b.totals.limit > 0) anyLimit = true;
      });
      const spent = weekSpend.total;
      const left = anyLimit ? limit - spent : null;
      return {
        limit: Math.round(limit),
        spent,
        left: left === null ? null : Math.round(left),
        daysLeft: 0,
      };
    }
    // quarter / year: whole calendar months, so budget totals add up exactly.
    let limit = 0;
    let spent = 0;
    let anyLimit = false;
    for (const b of bs as BudgetsResponse[]) {
      limit += b.totals.limit;
      spent += b.totals.budgetSpent;
      if (b.totals.limit > 0) anyLimit = true;
    }
    const left = anyLimit ? limit - spent : null;
    return { limit, spent, left, daysLeft: 0 };
  }, [data, budgetMonths, weekSpend]);

  const catById = useMemo(
    () => new Map(categories.map((c) => [c.id, c] as const)),
    [categories],
  );

  if (activeDetail) {
    return (
      <CategoryDetail
        category={activeDetail.category}
        categories={categories}
        initialRange={activeDetail.range}
        initialPeriod={activeDetail.periodKey}
        onBack={() => setDetail(null)}
        onChanged={refresh}
      />
    );
  }

  const summary = data?.summary;
  const breakdown = data?.breakdown;
  const total = breakdown?.total ?? 0;

  const segments: DonutSegment[] =
    tab === 'categories'
      ? (breakdown?.byCategory ?? [])
          .filter((c) => c.amount > 0)
          .map((c) => ({
            label: c.name,
            amount: c.amount,
            color: c.color,
          }))
      : (breakdown?.byTag ?? [])
          .filter((t) => t.amount > 0)
          .map((t, i) => ({
            label: t.tag,
            amount: t.amount,
            color: `hsl(${(i * 47) % 360} 45% 55%)`,
          }));

  const rows: (CategorySpend | TagSpend)[] =
    tab === 'categories'
      ? (breakdown?.byCategory ?? [])
      : (breakdown?.byTag ?? []);
  const visibleRows = showAll ? rows : rows.slice(0, 4);

  return (
    <section aria-label="Spending">
      <div
        className="spending-ranges"
        role="tablist"
        aria-label="Spending range"
      >
        {RANGES.map((r) => (
          <button
            key={r.key}
            className={`pill${range === r.key ? ' pill-active' : ''}`}
            role="tab"
            aria-selected={range === r.key}
            onClick={() => {
              setRange(r.key);
              setPeriodKey(undefined);
              setData(null);
            }}
          >
            {r.label}
          </button>
        ))}
      </div>

      {loading && data && !billUpdating && (
        <div style={{ margin: '-4px 0 8px' }}>
          <UpdatingIndicator label={`Loading ${range}…`} />
        </div>
      )}

      {data && data.range === range && (
        <div
          ref={periodPickerRef}
          className="period-picker"
          role="listbox"
          aria-label="Period"
        >
          {data.periods.map((p) => (
            <button
              key={`${p.key}:${p.key === data.period.key}`}
              role="option"
              aria-selected={p.key === data.period.key}
              className={`period-chip${p.key === data.period.key ? ' period-chip-active' : ''}`}
              onClick={() => setPeriodKey(p.key)}
            >
              <span className="period-chip-label">{p.label}</span>
              <MiniPair income={p.income} spend={p.spend} />
            </button>
          ))}
        </div>
      )}

      {error && <ErrorState message={error} />}
      {!data && loading && !error && <Loading />}

      {data && summary && (
        <>
          <div className="card" style={{ marginBottom: 12 }} aria-busy={billUpdating}>
            <div className="summary-grid">
              <div>
                <div className="muted" style={{ fontSize: 13 }}>
                  Income
                </div>
                <div style={{ fontSize: 20, fontWeight: 700, color: 'var(--good)' }}>
                  {money(summary.income)}
                </div>
              </div>
              <div>
                <button
                  onClick={() => setShowSplit((v) => !v)}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 4,
                    color: 'var(--text)',
                  }}
                  aria-expanded={showSplit}
                >
                  <span className="muted" style={{ fontSize: 13 }}>
                    Total spent
                  </span>
                  <ChevronRight
                    size={14}
                    style={{
                      transform: showSplit ? 'rotate(90deg)' : 'none',
                      color: 'var(--muted)',
                    }}
                  />
                </button>
                <div style={{ fontSize: 20, fontWeight: 700 }}>
                  {money(summary.totalSpent)}
                </div>
                {showSplit && (
                  <div className="muted" style={{ fontSize: 13 }}>
                    Bills {money(summary.billsSpent)} · Spending{' '}
                    {money(summary.otherSpent)}
                  </div>
                )}
              </div>
              <div>
                <div className="muted" style={{ fontSize: 13 }}>
                  Net
                </div>
                <div
                  style={{
                    fontSize: 20,
                    fontWeight: 700,
                    color: summary.net < 0 ? 'var(--warn)' : 'var(--good)',
                  }}
                >
                  {summary.net < 0 ? '-' : '+'}
                  {money(Math.abs(summary.net))}
                </div>
              </div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <p className="muted" style={{ margin: '8px 0 0', fontSize: 12 }}>
                {data.period.label}
              </p>
              {billUpdating && <UpdatingIndicator />}
            </div>
          </div>

          {periodBudget && (
            <BudgetStatus
              budget={periodBudget}
              past={!data.period.current}
              onOpen={onOpenBudgets}
            />
          )}

          <div className="card" style={{ marginBottom: 12 }} aria-busy={billUpdating}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                marginBottom: 8,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <h2 style={{ margin: 0, fontSize: 18 }}>Breakdown</h2>
                {billUpdating && <UpdatingIndicator />}
              </div>
              <label
                className="switch-row"
                style={{ fontSize: 13, gap: 6 }}
              >
                Include bills
                <input
                  type="checkbox"
                  checked={includeBills}
                  onChange={(e) => setIncludeBills(e.target.checked)}
                />
              </label>
            </div>
            <div className="segmented" role="tablist" aria-label="Breakdown by">
              <button
                role="tab"
                aria-selected={tab === 'categories'}
                className={tab === 'categories' ? 'active' : ''}
                onClick={() => setTab('categories')}
              >
                Categories
              </button>
              <button
                role="tab"
                aria-selected={tab === 'tags'}
                className={tab === 'tags' ? 'active' : ''}
                onClick={() => setTab('tags')}
              >
                Tags
              </button>
            </div>

            {total === 0 ? (
              <p className="muted" style={{ margin: '12px 0 0' }}>
                No spending in this period.
              </p>
            ) : (
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  marginTop: 12,
                }}
              >
                <Donut
                  key={`${data.range}:${data.period.key}:${includeBills}:${tab}`}
                  segments={segments}
                  centerTop={
                    data.range === 'week' && !data.period.current
                      ? `Week of ${new Date(
                          `${data.period.start}T00:00:00Z`,
                        ).toLocaleDateString('en-US', {
                          month: 'short',
                          day: 'numeric',
                          timeZone: 'UTC',
                        })}`
                      : `Total spent in ${
                          data.range === 'month'
                            ? monthLabel(data.period.start.slice(0, 7))
                            : data.period.label.replace(/^This /, 'this ')
                        }`
                  }
                  centerBottom={money(total)}
                />
                <div style={{ width: '100%', minWidth: 0 }}>
                  {visibleRows.map((r) =>
                    'tag' in r ? (
                      <TagRow key={r.tag} row={r} total={total} />
                    ) : (
                      <CategoryRow
                        key={r.categoryId}
                        row={r}
                        total={total}
                        onClick={() =>
                          setDetail({
                            category: r,
                            rootViewResetToken,
                            range: data.range,
                            periodKey: data.period.key,
                          })
                        }
                      />
                    ),
                  )}
                  {rows.length === 0 && (
                    <p className="muted" style={{ fontSize: 13 }}>
                      Nothing to show.
                    </p>
                  )}
                  {rows.length > 4 && (
                    <button
                      className="see-more"
                      onClick={() => setShowAll((v) => !v)}
                    >
                      {showAll ? 'Show less' : `See more (${rows.length - 4})`}
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          {data.trends.length > 0 && (
            <div className="card" style={{ marginBottom: 12 }}>
              <h2 style={{ margin: '0 0 8px', fontSize: 18 }}>Trends</h2>
              <p className="muted" style={{ margin: '0 0 8px', fontSize: 12 }}>
                This month vs. 3- and 6-month averages
              </p>
              {data.trends.map((t) => {
                const delta = t.avg3 > 0 ? t.current - t.avg3 : null;
                return (
                  <button
                    type="button"
                    key={t.categoryId}
                    aria-label={`View ${t.name} transactions`}
                    onClick={() =>
                      setDetail({
                        category: t,
                        rootViewResetToken,
                        range: data.range,
                        periodKey: data.period.key,
                      })
                    }
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 10,
                      padding: '8px 0',
                      borderBottom: '1px solid var(--line)',
                      width: '100%',
                      textAlign: 'left',
                    }}
                  >
                    <CategoryIcon icon={t.icon} color={t.color} size={34} />
                    <span style={{ flex: 1, minWidth: 0 }}>
                      <span style={{ display: 'block', fontSize: 15 }}>
                        {t.name}
                      </span>
                      <span className="muted" style={{ fontSize: 12 }}>
                        avg {money(t.avg3)} (3 mo) · {money(t.avg6)} (6 mo)
                      </span>
                    </span>
                    <span style={{ textAlign: 'right' }}>
                      <span style={{ display: 'block', fontWeight: 600 }}>
                        {money(t.current)}
                      </span>
                      {delta !== null && delta !== 0 && (
                        <span
                          className="muted"
                          style={{
                            fontSize: 12,
                            color: delta > 0 ? 'var(--warn)' : 'var(--good)',
                          }}
                        >
                          {delta > 0 ? '+' : ''}
                          {money(delta)} vs avg
                        </span>
                      )}
                    </span>
                    <ChevronRight size={16} className="muted" />
                  </button>
                );
              })}
            </div>
          )}

          {data.frequent.length > 0 && (
            <CardList
              title="Frequent merchants"
              rows={data.frequent}
              updating={billUpdating}
              renderRow={(m, i) => (
                <div
                  key={m.key}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    padding: '8px 0',
                    borderBottom: '1px solid var(--line)',
                  }}
                >
                  <span
                    className="muted"
                    style={{
                      width: 34,
                      height: 34,
                      borderRadius: 8,
                      background: 'var(--bg)',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontSize: 12,
                      fontWeight: 600,
                      flexShrink: 0,
                    }}
                  >
                    {i < 3 ? `${m.count}x` : ''}
                  </span>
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
                      {m.name}
                    </span>
                    <span className="muted" style={{ fontSize: 12 }}>
                      avg {money(m.avg)}
                    </span>
                  </span>
                  <span style={{ fontWeight: 600 }}>{money(m.total)}</span>
                </div>
              )}
              limit={3}
            />
          )}

          {data.largest.length > 0 && (
            <div className="card" style={{ marginBottom: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <h2 style={{ margin: '0 0 4px', fontSize: 18 }}>
                  Largest purchases
                </h2>
                {billUpdating && <UpdatingIndicator />}
              </div>
              <p className="muted" style={{ margin: '0 0 8px', fontSize: 12 }}>
                Tap a transaction to ignore it.
              </p>
              {data.largest.slice(0, showAllLarge ? undefined : 3).map((t) => (
                <TxnRow
                  key={t.id}
                  txn={t}
                  category={catById.get(t.categoryId)}
                  onClick={() => setTxnDetail(t)}
                />
              ))}
              {data.largest.length > 3 && (
                <button
                  className="see-more"
                  onClick={() => setShowAllLarge((v) => !v)}
                >
                  {showAllLarge
                    ? 'Show less'
                    : `See more (${data.largest.length - 3})`}
                </button>
              )}
            </div>
          )}

          {data.uncategorized.count > 0 && (
            <div className="card" style={{ marginBottom: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <h2 style={{ margin: '0 0 8px', fontSize: 18 }}>
                  Needs categorizing
                </h2>
                {billUpdating && <UpdatingIndicator />}
              </div>
              {data.uncategorized.items.map((t) => (
                <UncategorizedRow
                  key={t.id}
                  txn={t}
                  category={catById.get(t.categoryId)}
                  onPickCategory={() => setCatForTxn(t)}
                  onOpen={() => setTxnDetail(t)}
                />
              ))}
              <p className="muted" style={{ margin: '4px 0 0', fontSize: 12 }}>
                {data.uncategorized.count} uncategorized transaction
                {data.uncategorized.count === 1 ? '' : 's'} — tap one to
                categorize.
              </p>
            </div>
          )}

          {data.excluded.length > 0 && (
            <div className="card" style={{ marginBottom: 12 }}>
              <h2 style={{ margin: '0 0 8px', fontSize: 18 }}>
                Not counted as spending
              </h2>
              {data.excluded.map((e) => (
                <button
                  type="button"
                  key={e.categoryId}
                  aria-label={`View ${e.count} transactions in ${e.name}`}
                  onClick={() =>
                    setDetail({
                      category: e,
                      rootViewResetToken,
                      range: data.range,
                      periodKey: data.period.key,
                    })
                  }
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    padding: '8px 0',
                    borderBottom: '1px solid var(--line)',
                    width: '100%',
                    textAlign: 'left',
                  }}
                >
                  <CategoryIcon icon={e.icon} color={e.color} size={34} />
                  <span style={{ flex: 1, fontSize: 15 }}>
                    {e.name} <span className="muted">({e.count})</span>
                  </span>
                  <span style={{ fontWeight: 600 }}>{money(e.amount)}</span>
                  <ChevronRight size={16} className="muted" />
                </button>
              ))}
            </div>
          )}
        </>
      )}

      {txnDetail && (
        <TxnDetail
          txn={txnDetail}
          categories={categories}
          onClose={() => setTxnDetail(null)}
          onUpdated={(u) => {
            setTxnDetail(u);
            refresh();
          }}
          onDeleted={() => {
            setTxnDetail(null);
            refresh();
          }}
        />
      )}
      {catForTxn && (
        <QuickCategory
          txn={catForTxn}
          categories={categories}
          onClose={() => setCatForTxn(null)}
          onSaved={() => {
            setCatForTxn(null);
            refresh();
          }}
        />
      )}
    </section>
  );
}

function CategoryRow({
  row,
  total,
  onClick,
}: {
  row: CategorySpend;
  total: number;
  onClick: () => void;
}) {
  const negative = row.amount < 0;
  const pct = total > 0 ? Math.round((row.amount / total) * 100) : 0;
  return (
    <button
      onClick={onClick}
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        padding: '8px 0',
        borderBottom: '1px solid var(--line)',
        width: '100%',
        textAlign: 'left',
        minHeight: 48,
      }}
    >
      <CategoryIcon icon={row.icon} color={row.color} size={34} />
      <span style={{ flex: 1, minWidth: 0 }}>
        <span style={{ display: 'block', fontSize: 15 }}>{row.name}</span>
        <span className="muted" style={{ fontSize: 12 }}>
          {negative ? 'refund' : `${Math.max(0, pct)}% of spend`}
        </span>
      </span>
      {row.hasRefunds && (
        <ArrowDownLeft size={14} className="muted" aria-label="Includes refunds" />
      )}
      <span
        style={{
          fontWeight: 600,
          color: negative ? 'var(--good)' : undefined,
        }}
      >
        {negative ? '+' : ''}
        {money(Math.abs(row.amount))}
      </span>
      <ChevronRight size={16} className="muted" />
    </button>
  );
}

function UpdatingIndicator({ label = 'Updating' }: { label?: string }) {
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
      {label}
    </span>
  );
}

function TagRow({ row, total }: { row: TagSpend; total: number }) {
  const negative = row.amount < 0;
  const pct = total > 0 ? Math.round((row.amount / total) * 100) : 0;
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        padding: '8px 0',
        borderBottom: '1px solid var(--line)',
      }}
    >
      <CategoryIcon icon="tag" color="var(--muted)" size={34} />
      <span style={{ flex: 1, minWidth: 0 }}>
        <span style={{ display: 'block', fontSize: 15 }}>{row.tag}</span>
        <span className="muted" style={{ fontSize: 12 }}>
          {row.count} txn{row.count === 1 ? '' : 's'}
          {!negative ? ` · ${Math.max(0, pct)}% of spend` : ''}
        </span>
      </span>
      <span
        style={{
          fontWeight: 600,
          color: negative ? 'var(--good)' : undefined,
        }}
      >
        {negative ? '+' : ''}
        {money(Math.abs(row.amount))}
      </span>
    </div>
  );
}

function CardList<T>({
  title,
  rows,
  renderRow,
  limit = 3,
  updating = false,
}: {
  title: string;
  rows: T[];
  renderRow: (row: T, index: number) => JSX.Element;
  limit?: number;
  updating?: boolean;
}) {
  const [all, setAll] = useState(false);
  const visible = all ? rows : rows.slice(0, limit);
  return (
    <div className="card" style={{ marginBottom: 12 }} aria-busy={updating}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <h2 style={{ margin: '0 0 8px', fontSize: 18 }}>{title}</h2>
        {updating && <UpdatingIndicator />}
      </div>
      {visible.map(renderRow)}
      {rows.length > limit && (
        <button className="see-more" onClick={() => setAll((v) => !v)}>
          {all ? 'Show less' : `See more (${rows.length - limit})`}
        </button>
      )}
    </div>
  );
}

function BudgetStatus({
  budget,
  past,
  onOpen,
}: {
  budget: PeriodBudget;
  past: boolean;
  onOpen?: () => void;
}) {
  const over = budget.left != null && budget.left < 0;
  return (
    <button
      className="card"
      onClick={onOpen}
      style={{
        display: 'block',
        width: '100%',
        textAlign: 'left',
        marginBottom: 12,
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
        <span style={{ fontWeight: 600, fontSize: 15 }}>
          {over
            ? past
              ? 'Over budget'
              : 'You are over budget'
            : past
              ? 'Under budget'
              : 'You are on track'}
        </span>
        {budget.left != null && (
          <span
            style={{
              fontSize: 20,
              fontWeight: 700,
              color: over ? 'var(--warn)' : 'var(--good)',
            }}
          >
            {over
              ? `${money(-budget.left)} over`
              : past
                ? `${money(budget.left)} under`
                : `${money(budget.left)} left`}
          </span>
        )}
      </div>
      {budget.limit > 0 && (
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
                width: `${Math.min(100, (budget.spent / budget.limit) * 100)}%`,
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
            }}
          >
            <span>{money(budget.spent)} spent</span>
            <span>{money(budget.limit)} budget</span>
          </div>
        </>
      )}
      {budget.left != null && budget.daysLeft > 0 && (
        <p className="muted" style={{ margin: '8px 0 0', fontSize: 13 }}>
          {budget.left > 0
            ? `$${Math.max(0, Math.round(budget.left / 100 / budget.daysLeft))} a day for ${budget.daysLeft} days`
            : 'Over budget this month. $0 a day left to plan.'}
        </p>
      )}
    </button>
  );
}

function UncategorizedRow({
  txn,
  category,
  onPickCategory,
  onOpen,
}: {
  txn: Transaction;
  category?: Category;
  onPickCategory: () => void;
  onOpen: () => void;
}) {
  const [y, m, d] = txn.date.split('-').map(Number);
  const dateLabel = new Date(Date.UTC(y, m - 1, d)).toLocaleDateString(
    'en-US',
    { month: 'short', day: 'numeric', timeZone: 'UTC' },
  );
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 4,
        padding: '4px 0',
        minHeight: 48,
      }}
    >
      <button
        className="icon-btn"
        aria-label="Pick a category"
        onClick={onPickCategory}
        style={{ padding: 4 }}
      >
        <CategoryIcon icon={category?.icon} color={category?.color} size={36} />
      </button>
      <button
        onClick={onOpen}
        style={{
          flex: 1,
          display: 'flex',
          alignItems: 'center',
          gap: 10,
          textAlign: 'left',
          minWidth: 0,
        }}
      >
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
            {txn.customName || txn.name}
          </span>
          <span className="muted" style={{ fontSize: 12 }}>
            {dateLabel}
          </span>
        </span>
        <span className="txn-amount">{money(txn.amount)}</span>
      </button>
    </div>
  );
}

function QuickCategory({
  txn,
  categories,
  onClose,
  onSaved,
}: {
  txn: Transaction;
  categories: Category[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [catId, setCatId] = useState(txn.categoryId);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const save = async () => {
    setSaving(true);
    setError('');
    try {
      await updateTransaction(txn.id, { categoryId: catId });
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save');
      setSaving(false);
    }
  };

  return (
    <Sheet title="Categorize" onClose={onClose}>
      <p className="muted" style={{ fontSize: 13, marginTop: 0 }}>
        {txn.customName || txn.name}
      </p>
      <CategoryPicker
        categories={categories}
        value={catId}
        onChange={setCatId}
      />
      {error && <p className="error">{error}</p>}
      <button className="btn" onClick={save} disabled={saving}>
        {saving ? 'Saving…' : 'Save'}
      </button>
    </Sheet>
  );
}
