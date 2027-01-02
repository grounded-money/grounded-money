import {
  todayNY,
  txnRowsForMonths,
} from './transactions.js';
import { listCategories, CategoryError, type Category } from './categories.js';
import { BILLS_KEY, getBudgets, isFundCat, spendByCategory } from './budgets.js';
import { queryAll } from './db.js';

export type SpendRange = 'week' | 'month' | 'quarter' | 'year';

export interface Period {
  key: string;
  label: string;
  start: string; // YYYY-MM-DD inclusive
  end: string; // YYYY-MM-DD inclusive
  current: boolean;
}

interface TxnLike {
  id?: string;
  date: string;
  amount: number;
  name?: string;
  customName?: string | null;
  merchantName?: string | null;
  description?: string | null;
  categoryId: string;
  ignore?: string;
  tags?: string[];
  splits?: { categoryId: string; amount: number }[];
}

const SPEND_GROUPS = new Set(['bills', 'spending']);

function parseDate(d: string) {
  const [y, m, dd] = d.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, dd));
}

function fmtDate(dt: Date) {
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

function addDays(d: string, n: number) {
  const dt = parseDate(d);
  dt.setUTCDate(dt.getUTCDate() + n);
  return fmtDate(dt);
}

export function monthKey(d: string) {
  return d.slice(0, 7);
}

function shiftMonthKey(month: string, delta: number) {
  const [y, m] = month.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;
}

function monthLabelShort(month: string) {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-US', {
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

function quarterOf(month: string) {
  const [y, m] = month.split('-').map(Number);
  return { y, q: Math.floor((m - 1) / 3) + 1 };
}

function shiftQuarter(y: number, q: number, delta: number) {
  const idx = y * 4 + (q - 1) + delta;
  return { y: Math.floor(idx / 4), q: (idx % 4) + 1 };
}

function quarterKey(y: number, q: number) {
  return `${y}-Q${q}`;
}

function quarterRange(y: number, q: number): { start: string; end: string } {
  const m0 = (q - 1) * 3 + 1;
  const start = `${y}-${String(m0).padStart(2, '0')}-01`;
  const endMonth = shiftMonthKey(`${y}-${String(m0).padStart(2, '0')}`, 2);
  const [ey, em] = endMonth.split('-').map(Number);
  const last = new Date(Date.UTC(ey, em, 0)).getUTCDate();
  return { start, end: `${endMonth}-${String(last).padStart(2, '0')}` };
}

function weekStart(d: string) {
  // Monday-start week containing date d.
  const dt = parseDate(d);
  const dow = dt.getUTCDay(); // 0=Sun
  const back = (dow + 6) % 7;
  dt.setUTCDate(dt.getUTCDate() - back);
  return fmtDate(dt);
}

/**
 * Periods for the range picker. The last period contains `today` and is
 * truncated at today; earlier periods are complete.
 */
export function buildPeriods(range: SpendRange, today: string): Period[] {
  const periods: Period[] = [];
  if (range === 'week') {
    const curStart = weekStart(today);
    for (let i = 11; i >= 0; i--) {
      const start = addDays(curStart, -7 * i);
      const naturalEnd = addDays(start, 6);
      const end = i === 0 ? today : naturalEnd;
      const s = parseDate(start);
      const e = parseDate(end);
      const label =
        i === 0
          ? 'This week'
          : `${s.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })} – ${e.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })}`;
      periods.push({
        key: start,
        label,
        start,
        end,
        current: i === 0,
      });
    }
    return periods;
  }
  if (range === 'month') {
    const cur = monthKey(today);
    for (let i = 11; i >= 0; i--) {
      const mk = shiftMonthKey(cur, -i);
      const [y, m] = mk.split('-').map(Number);
      const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
      periods.push({
        key: mk,
        label: i === 0 ? 'This month' : monthLabelShort(mk),
        start: `${mk}-01`,
        end: i === 0 ? today : `${mk}-${String(last).padStart(2, '0')}`,
        current: i === 0,
      });
    }
    return periods;
  }
  if (range === 'quarter') {
    const cm = monthKey(today);
    const { y: cy, q: cq } = quarterOf(cm);
    for (let i = 7; i >= 0; i--) {
      const { y, q } = shiftQuarter(cy, cq, -i);
      const { start, end: natEnd } = quarterRange(y, q);
      const end = i === 0 ? today : natEnd;
      periods.push({
        key: quarterKey(y, q),
        label: i === 0 ? 'This quarter' : `Q${q} ${y}`,
        start,
        end,
        current: i === 0,
      });
    }
    return periods;
  }
  // year
  const cy = Number(today.slice(0, 4));
  for (let i = 5; i >= 0; i--) {
    const y = cy - i;
    periods.push({
      key: String(y),
      label: i === 0 ? 'This year' : String(y),
      start: `${y}-01-01`,
      end: i === 0 ? today : `${y}-12-31`,
      current: i === 0,
    });
  }
  return periods;
}

export function partsOf(t: TxnLike) {
  return Array.isArray(t.splits) && t.splits.length > 0
    ? t.splits
    : [{ categoryId: t.categoryId, amount: t.amount }];
}

function inPeriod(t: TxnLike, start: string, end: string) {
  return t.date >= start && t.date <= end;
}

export interface CategorySpend {
  categoryId: string;
  name: string;
  icon: string;
  color: string;
  group: Category['group'];
  amount: number; // cents, net (refunds reduce)
  count: number;
  hasRefunds: boolean;
}

export interface TagSpend {
  tag: string;
  amount: number;
  count: number;
}

export interface MerchantSpend {
  key: string;
  name: string;
  count: number;
  total: number;
  avg: number;
}

export interface CategoryTrend {
  categoryId: string;
  name: string;
  icon: string;
  color: string;
  current: number;
  avg3: number;
  avg6: number;
}

export type CategoryHistoryMonths = 1 | 3 | 6 | 12;

export function categoryHistoryMonthKeys(
  today: string,
  historyMonths: CategoryHistoryMonths,
) {
  const currentMonth = monthKey(today);
  return Array.from({ length: historyMonths }, (_, i) =>
    shiftMonthKey(currentMonth, -(historyMonths - 1 - i)),
  );
}

/**
 * Sum of a transaction's parts that count as spending. `includeBills=false`
 * drops the bills group. Returns 0 for excluded/income/ignored-everything.
 */
export function txnSpendAmount(
  t: TxnLike,
  catGroup: Map<string, Category['group']>,
  includeBills: boolean,
): number {
  if (t.ignore === 'everything') return 0;
  let sum = 0;
  for (const p of partsOf(t)) {
    const g = catGroup.get(p.categoryId);
    if (!g || !SPEND_GROUPS.has(g)) continue;
    if (!includeBills && g === 'bills') continue;
    sum += p.amount;
  }
  return sum;
}

export interface PeriodAgg {
  income: number;
  totalSpent: number;
  billsSpent: number;
  otherSpent: number;
  byCategory: CategorySpend[];
  byTag: TagSpend[];
  excluded: CategorySpend[];
}

export function aggregatePeriod(
  txns: TxnLike[],
  cats: Category[],
  start: string,
  end: string,
  includeBills: boolean,
): PeriodAgg {
  const catById = new Map(cats.map((c) => [c.id, c] as const));
  const catGroup = new Map(cats.map((c) => [c.id, c.group] as const));

  let income = 0;
  let totalSpent = 0;
  let billsSpent = 0;
  const catMap = new Map<
    string,
    { amount: number; count: number; hasRefunds: boolean }
  >();
  const tagMap = new Map<string, { amount: number; count: number }>();
  const exclMap = new Map<string, { amount: number; count: number }>();

  for (const t of txns) {
    if (!inPeriod(t, start, end) || t.ignore === 'everything') continue;
    const spend = txnSpendAmount(t, catGroup, includeBills);
    let txnInScope = false;
    const countedExcluded = new Set<string>();
    for (const p of partsOf(t)) {
      const g = catGroup.get(p.categoryId);
      const c = catById.get(p.categoryId);
      if (!g || !c) continue;
      if (g === 'income') income -= p.amount;
      if (g === 'excluded') {
        const e = exclMap.get(p.categoryId) ?? { amount: 0, count: 0 };
        e.amount += p.amount;
        if (!countedExcluded.has(p.categoryId)) {
          e.count += 1;
          countedExcluded.add(p.categoryId);
        }
        exclMap.set(p.categoryId, e);
      }
      if (SPEND_GROUPS.has(g) && (includeBills || g !== 'bills')) {
        const e = catMap.get(p.categoryId) ?? {
          amount: 0,
          count: 0,
          hasRefunds: false,
        };
        e.amount += p.amount;
        e.count += 1;
        if (p.amount < 0) e.hasRefunds = true;
        catMap.set(p.categoryId, e);
        if (g === 'bills') billsSpent += p.amount;
        txnInScope = true;
      }
    }
    if (!txnInScope) continue;
    totalSpent += spend;
    for (const tag of t.tags ?? []) {
      const e = tagMap.get(tag) ?? { amount: 0, count: 0 };
      e.amount += spend;
      e.count += 1;
      tagMap.set(tag, e);
    }
  }

  const otherSpent = totalSpent - billsSpent;

  const byCategory: CategorySpend[] = [...catMap.entries()]
    .map(([id, v]) => {
      const c = catById.get(id)!;
      return {
        categoryId: id,
        name: c.name,
        icon: c.icon,
        color: c.color,
        group: c.group,
        amount: v.amount,
        count: v.count,
        hasRefunds: v.hasRefunds,
      };
    })
    .filter((r) => r.amount !== 0)
    .sort((a, b) => b.amount - a.amount);

  const byTag: TagSpend[] = [...tagMap.entries()]
    .map(([tag, v]) => ({ tag, amount: v.amount, count: v.count }))
    .filter((r) => r.amount !== 0)
    .sort((a, b) => b.amount - a.amount);

  const excluded: CategorySpend[] = [...exclMap.entries()]
    .map(([id, v]) => {
      const c = catById.get(id);
      return {
        categoryId: id,
        name: c?.name ?? id,
        icon: c?.icon ?? 'tag',
        color: c?.color ?? '#4A6B86',
        group: 'excluded' as const,
        amount: v.amount,
        count: v.count,
        hasRefunds: false,
      };
    })
    .filter((r) => r.amount !== 0 || r.count > 0)
    .sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount));

  return { income, totalSpent, billsSpent, otherSpent, byCategory, byTag, excluded };
}

export function merchantKey(t: TxnLike) {
  return (t.customName || t.merchantName || t.name || '').trim().toLowerCase();
}

export function frequentMerchants(
  txns: TxnLike[],
  catGroup: Map<string, Category['group']>,
  start: string,
  end: string,
  includeBills: boolean,
  limit = 10,
): MerchantSpend[] {
  const map = new Map<
    string,
    { name: string; count: number; total: number }
  >();
  for (const t of txns) {
    if (!inPeriod(t, start, end)) continue;
    const spend = txnSpendAmount(t, catGroup, includeBills);
    if (spend <= 0) continue;
    const key = merchantKey(t);
    if (!key) continue;
    const e = map.get(key) ?? {
      name: t.customName || t.merchantName || t.name || key,
      count: 0,
      total: 0,
    };
    e.count += 1;
    e.total += spend;
    map.set(key, e);
  }
  return [...map.entries()]
    .map(([key, v]) => ({
      key,
      name: v.name,
      count: v.count,
      total: v.total,
      avg: Math.round(v.total / v.count),
    }))
    .sort((a, b) => b.count - a.count || b.total - a.total)
    .slice(0, limit);
}

export function categoryTrends(
  txns: TxnLike[],
  cats: Category[],
  today: string,
  limit = 8,
): CategoryTrend[] {
  const catGroup = new Map(cats.map((c) => [c.id, c.group] as const));
  const catById = new Map(cats.map((c) => [c.id, c] as const));
  const curMonth = monthKey(today);
  const months = Array.from({ length: 6 }, (_, i) =>
    shiftMonthKey(curMonth, -i),
  ); // [current, -1, ..., -5]

  // monthly[month][catId] = spend
  const monthly = new Map<string, Map<string, number>>();
  for (const t of txns) {
    if (t.ignore === 'everything') continue;
    const mk = monthKey(t.date);
    if (!months.includes(mk)) continue;
    const m = monthly.get(mk) ?? new Map<string, number>();
    // attribute per category for accuracy
    for (const p of partsOf(t)) {
      const g = catGroup.get(p.categoryId);
      if (!g || !SPEND_GROUPS.has(g)) continue;
      m.set(p.categoryId, (m.get(p.categoryId) ?? 0) + p.amount);
    }
    monthly.set(mk, m);
  }

  const totals = new Map<string, number>();
  for (const [mk, m] of monthly) {
    if (mk !== curMonth) continue;
    for (const [id, v] of m) totals.set(id, (totals.get(id) ?? 0) + v);
  }

  return [...totals.entries()]
    .map(([id, current]) => {
      const prev3 = months.slice(1, 4);
      const prev6 = months.slice(1, 7);
      const avg = (ms: string[]) => {
        let s = 0;
        for (const mk of ms) s += monthly.get(mk)?.get(id) ?? 0;
        return Math.round(s / ms.length);
      };
      const c = catById.get(id);
      return {
        categoryId: id,
        name: c?.name ?? id,
        icon: c?.icon ?? 'tag',
        color: c?.color ?? '#A3B5AD',
        current,
        avg3: avg(prev3),
        avg6: avg(prev6),
      };
    })
    .filter((r) => r.current !== 0)
    .sort((a, b) => b.current - a.current)
    .slice(0, limit);
}

/** Largest spending transactions in the period (positive spend parts only). */
export function largestPurchases(
  txns: TxnLike[],
  catGroup: Map<string, Category['group']>,
  start: string,
  end: string,
  includeBills: boolean,
  limit = 10,
) {
  return txns
    .filter((t) => inPeriod(t, start, end))
    .map((t) => ({ t, spend: txnSpendAmount(t, catGroup, includeBills) }))
    .filter((x) => x.spend > 0)
    .sort((a, b) => b.spend - a.spend)
    .slice(0, limit)
    .map(({ t, spend }) => {
      const { PK: _pk, SK: _sk, ...rest } = t as unknown as Record<
        string,
        unknown
      >;
      return { ...rest, spendAmount: spend } as TxnLike & {
        spendAmount: number;
      };
    });
}

export function uncategorizedInPeriod(
  txns: TxnLike[],
  catGroup: Map<string, Category['group']>,
  start: string,
  end: string,
  includeBills: boolean,
  limit = 10,
) {
  const items = txns.filter((t) => {
    if (!inPeriod(t, start, end)) return false;
    const splits = t.splits;
    const isUncat =
      !splits || splits.length === 0
        ? t.categoryId === 'uncategorized'
        : splits.every((s) => s.categoryId === 'uncategorized');
    return isUncat && txnSpendAmount(t, catGroup, includeBills) > 0;
  });
  return {
    count: items.length,
    items: items
      .sort((a, b) => `${b.date}#${b.id ?? ''}`.localeCompare(`${a.date}#${a.id ?? ''}`))
      .slice(0, limit)
      .map((t) => {
        const { PK: _pk, SK: _sk, ...rest } = t as unknown as Record<
          string,
          unknown
        >;
        return rest;
      }),
  };
}

// ---------- API ----------

export async function getSpending(
  rangeParam: string | undefined,
  includeBillsParam: string | undefined,
  periodParam: string | undefined,
) {
  const range: SpendRange =
    rangeParam === 'week' || rangeParam === 'quarter' || rangeParam === 'year'
      ? rangeParam
      : 'month';
  const includeBills = includeBillsParam !== '0' && includeBillsParam !== 'false';
  const today = todayNY();
  const periods = buildPeriods(range, today);

  // Only read the month partitions the picker can show (plus the 6 months
  // trends look back over, which the earliest period already covers).
  // Trends look back 6 months even when the picker shows less.
  const lastMonth = monthKey(today);
  const trendFloor = shiftMonthKey(lastMonth, -5);
  const firstMonth =
    monthKey(periods[0].start) < trendFloor
      ? monthKey(periods[0].start)
      : trendFloor;
  const neededMonths: string[] = [];
  for (let m = firstMonth; m <= lastMonth; m = shiftMonthKey(m, 1)) {
    neededMonths.push(m);
  }

  const [rows, cats] = await Promise.all([
    txnRowsForMonths(neededMonths),
    listCategories(),
  ]);
  const catList = cats as unknown as Category[];
  const txns = rows as unknown as TxnLike[];
  const catGroup = new Map(catList.map((c) => [c.id, c.group] as const));
  const period =
    periods.find((p) => p.key === periodParam) ??
    periods[periods.length - 1];

  // Mini bars for every period.
  const periodStats = periods.map((p) => {
    const agg = aggregatePeriod(txns, catList, p.start, p.end, true);
    return {
      key: p.key,
      label: p.label,
      start: p.start,
      end: p.end,
      current: p.current,
      income: agg.income,
      spend: agg.totalSpent,
    };
  });

  const agg = aggregatePeriod(txns, catList, period.start, period.end, includeBills);
  const net = agg.income - agg.totalSpent;

  return {
    range,
    includeBills,
    period: {
      key: period.key,
      label: period.label,
      start: period.start,
      end: period.end,
      current: period.current,
    },
    periods: periodStats,
    summary: {
      income: agg.income,
      totalSpent: agg.totalSpent,
      billsSpent: agg.billsSpent,
      otherSpent: agg.otherSpent,
      net,
    },
    breakdown: {
      total: agg.totalSpent,
      byCategory: agg.byCategory,
      byTag: agg.byTag,
    },
    trends: categoryTrends(txns, catList, today),
    frequent: frequentMerchants(txns, catGroup, period.start, period.end, includeBills),
    largest: largestPurchases(txns, catGroup, period.start, period.end, includeBills),
    uncategorized: uncategorizedInPeriod(txns, catGroup, period.start, period.end, includeBills),
    excluded: agg.excluded,
  };
}

// ---------- category detail ----------

function daysInMonth(month: string) {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** Days of [start, end] that fall inside calendar month `month`. */
function monthOverlapDays(month: string, start: string, end: string) {
  const monthStart = `${month}-01`;
  const monthEnd = `${month}-${String(daysInMonth(month)).padStart(2, '0')}`;
  const s = start > monthStart ? start : monthStart;
  const e = end < monthEnd ? end : monthEnd;
  if (s > e) return 0;
  return (
    Math.round(
      (Date.parse(`${e}T00:00:00Z`) - Date.parse(`${s}T00:00:00Z`)) / 86400000,
    ) + 1
  );
}

export interface CategoryDetailOptions {
  /** SpendRange to view: week | month | quarter | year (default month). */
  range?: string;
  /** Period key within that range's picker (default: current period). */
  period?: string;
  /** How many consecutive periods the window covers, 1–4 (default 1). */
  units?: number;
}

const periodInfo = (p: Period) => ({
  key: p.key,
  label: p.label,
  start: p.start,
  end: p.end,
  current: p.current,
});

/**
 * Everything the category detail screen needs: a per-period series for the
 * bar chart, budget status across the window, the transaction list, and
 * whether the category is on a watch list. The window is `units` consecutive
 * periods of `range` ending at `period` (default: the current period).
 */
export async function getCategoryDetail(
  id: string,
  opts: CategoryDetailOptions = {},
) {
  const range: SpendRange =
    opts.range === 'week' || opts.range === 'quarter' || opts.range === 'year'
      ? opts.range
      : 'month';
  const units = Math.min(4, Math.max(1, Math.floor(opts.units ?? 1)));
  const today = todayNY();
  const periods = buildPeriods(range, today);
  const selIdx = periods.findIndex((p) => p.key === opts.period);
  const selected = periods[selIdx >= 0 ? selIdx : periods.length - 1];
  const windowPeriods = periods.slice(
    Math.max(0, selIdx >= 0 ? selIdx - units + 1 : periods.length - units),
    (selIdx >= 0 ? selIdx : periods.length - 1) + 1,
  );
  const start = windowPeriods[0].start;
  const end = selected.end;

  const windowMonths: string[] = [];
  for (let m = monthKey(start); m <= monthKey(end); m = shiftMonthKey(m, 1)) {
    windowMonths.push(m);
  }

  const [cats, watchRows, budgetMonths] = await Promise.all([
    listCategories(),
    queryAll('WATCH').catch(() => []),
    Promise.all(windowMonths.map((m) => getBudgets(m).catch(() => null))),
  ]);
  const catList = cats as unknown as Category[];
  const cat = catList.find((c) => c.id === id);
  if (!cat) throw new CategoryError('Category not found');

  const rows = await txnRowsForMonths(windowMonths);
  const txns = rows as unknown as TxnLike[];
  const seriesSpent = windowPeriods.map(() => 0);

  const windowTxns: TxnLike[] = [];
  const transactions: (TxnLike & { categoryAmount: number })[] = [];
  for (const t of txns) {
    if (t.ignore === 'everything') continue;
    if (t.date < start || t.date > end) continue;
    windowTxns.push(t);
    const parts = partsOf(t);
    const catAmount = parts
      .filter((p) => p.categoryId === id)
      .reduce((s, p) => s + p.amount, 0);
    if (catAmount === 0) continue;
    const pi = windowPeriods.findIndex(
      (p) => t.date >= p.start && t.date <= p.end,
    );
    if (pi >= 0) seriesSpent[pi] += catAmount;
    transactions.push({ ...t, categoryAmount: catAmount });
  }
  transactions.sort((a, b) =>
    `${b.date}#${(b.id as string) ?? ''}`.localeCompare(
      `${a.date}#${(a.id as string) ?? ''}`,
    ),
  );

  // Budget status across the window. Limits come from each month's budget
  // record prorated by days covered (exact for whole-month windows); actual
  // spend is computed from the window's transactions so partial months
  // (weeks) stay accurate.
  let budget: {
    limit: number | null;
    spent: number;
    budgetSpent: number;
    left: number | null;
  } | null = null;
  const budgetable =
    cat.group === 'bills' || (cat.group === 'spending' && !isFundCat(cat));
  if (budgetable && budgetMonths.some((b) => b != null)) {
    const key = cat.group === 'bills' ? BILLS_KEY : cat.id;
    const catGroup = new Map(catList.map((c) => [c.id, c.group] as const));
    const { spent: spentMap, budgetSpent: budgetMap } = spendByCategory(
      windowTxns,
      catGroup,
      'budget',
    );
    let spent = 0;
    let budgetSpent = 0;
    if (cat.group === 'bills') {
      for (const [cid, g] of catGroup) {
        if (g !== 'bills') continue;
        spent += spentMap.get(cid) ?? 0;
        budgetSpent += budgetMap.get(cid) ?? 0;
      }
    } else {
      spent = spentMap.get(cat.id) ?? 0;
      budgetSpent = budgetMap.get(cat.id) ?? 0;
    }
    let limit = 0;
    let anyLimit = false;
    windowMonths.forEach((m, i) => {
      const row = budgetMonths[i]?.categories.find((r) => r.key === key);
      if (row?.limit == null) return;
      anyLimit = true;
      limit +=
        row.limit * (monthOverlapDays(m, start, end) / daysInMonth(m));
    });
    const limitCents = Math.round(limit);
    budget = {
      limit: anyLimit ? limitCents : null,
      spent,
      budgetSpent,
      left: anyLimit ? limitCents - budgetSpent : null,
    };
  }

  const watching = watchRows.some(
    (w) => w.type === 'category' && w.value === id,
  );

  return {
    range,
    period: periodInfo(selected),
    periods: periods.map(periodInfo),
    series: windowPeriods.map((p, i) => ({
      key: p.key,
      label: p.label,
      start: p.start,
      end: p.end,
      spent: seriesSpent[i],
    })),
    category: cat,
    budget,
    watching,
    transactions: transactions.slice(0, 1000).map((t) => {
      const { PK: _pk, SK: _sk, ...rest } = t as unknown as Record<
        string,
        unknown
      >;
      return rest;
    }),
    total: transactions
      .slice(0, 1000)
      .reduce((s, t) => s + t.categoryAmount, 0),
  };
}
