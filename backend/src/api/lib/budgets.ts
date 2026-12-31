import { deleteItem, getItem, putItem, queryAll } from './db.js';
import { listCategories, type Category } from './categories.js';
import { now, todayNY, txnRowsForMonths } from './transactions.js';
import {
  prevStepDate,
  stepDate,
  type RecFrequency,
} from './recurring.js';

export class BudgetError extends Error {}

export const BUDGET_PK = 'BUDGET';
export const BILLS_KEY = 'group:bills';
const INCOME_KEY = 'INCOME';

const MONTH_RE = /^\d{4}-\d{2}$/;

function skFor(key: string, month: string) {
  return `${key}#${month}`;
}

function monthOfSk(sk: string) {
  return sk.slice(sk.lastIndexOf('#') + 1);
}

interface BudgetRecord {
  PK: string;
  SK: string;
  key: string;
  month: string;
  amount: number; // cents
}

async function loadBudgetRecords(): Promise<BudgetRecord[]> {
  const rows = await queryAll(BUDGET_PK);
  return rows
    .map((r) => ({
      PK: r.PK as string,
      SK: r.SK as string,
      key: (r.SK as string).slice(0, (r.SK as string).lastIndexOf('#')),
      month: monthOfSk(r.SK as string),
      amount: r.amount as number,
    }))
    .filter((r) => MONTH_RE.test(r.month));
}

/** Latest record at or before `month` wins; earlier months keep their own. */
export function effective(records: BudgetRecord[], key: string, month: string) {
  let best: BudgetRecord | null = null;
  for (const r of records) {
    if (r.key !== key || r.month > month) continue;
    if (!best || r.month > best.month) best = r;
  }
  return best?.amount ?? null;
}

// ---------- spending ----------

interface TxnLike {
  date: string;
  amount: number;
  categoryId: string;
  ignore?: string;
  splits?: { categoryId: string; amount: number }[];
}

/**
 * Per-category spend for a month. `budget` scope additionally excludes
 * transactions ignored "from budgets". Refunds (negative amounts) reduce the
 * category. Transactions ignored "from everything" never count.
 */
export function spendByCategory(
  txns: TxnLike[],
  catGroup: Map<string, Category['group']>,
  scope: 'all' | 'budget' = 'all',
) {
  const spent = new Map<string, number>();
  const budgetSpent = new Map<string, number>();
  const add = (map: Map<string, number>, k: string, v: number) =>
    map.set(k, (map.get(k) ?? 0) + v);

  for (const t of txns) {
    if (t.ignore === 'everything') continue;
    const budgetOk = scope === 'all' || t.ignore !== 'budget';
    const parts: { categoryId: string; amount: number }[] =
      Array.isArray(t.splits) && t.splits.length > 0
        ? t.splits
        : [{ categoryId: t.categoryId, amount: t.amount }];
    for (const p of parts) {
      if (!catGroup.has(p.categoryId)) continue; // unknown category id
      add(spent, p.categoryId, p.amount);
      if (budgetOk) add(budgetSpent, p.categoryId, p.amount);
    }
  }
  return { spent, budgetSpent };
}

function daysInMonth(month: string) {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

function shiftMonth(month: string, delta: number) {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

function monthRange(start: string, end: string) {
  const out: string[] = [];
  for (let m = start; m <= end; m = shiftMonth(m, 1)) out.push(m);
  return out;
}

// ---------- irregular expense funds ----------

export interface FundCategory extends Category {
  fund?: boolean;
  fundMode?: 'manual' | 'auto';
  fundTarget?: number | null;
  fundMonthly?: number | null;
  fundStart?: string | null;
}

export function isFundCat(c: Category): c is FundCategory {
  return (c as FundCategory).fund === true;
}

/** A recurring bill linked to a fund via RECUR.fundCategoryId. */
export interface FundBillRef {
  id: string;
  name: string;
  amount: number; // cents
  frequency: RecFrequency;
  avgDays: number | null;
  anchorDay: number | null;
  nextDate: string; // YYYY-MM-DD
}

export interface FundBillView {
  id: string;
  name: string;
  nextDate: string;
  amount: number;
}

export interface FundView {
  categoryId: string;
  name: string;
  icon: string;
  color: string;
  /** Contributions accrued minus fund spending, integer cents. */
  saved: number;
  /** Total spent from this fund since fundStart. */
  spent: number;
  /** Contributions counted through `month`. */
  contributions: number;
  /** Contribution counted for the viewed month. */
  monthlyContribution: number; // cents
  /** Manual funds with one linked bill: what auto would contribute now. */
  suggestedMonthly: number | null; // cents
  mode: 'manual' | 'auto';
  target: number | null; // cents
  fundStart: string | null; // YYYY-MM
  linkedBills: FundBillView[];
  warning: string | null;
}

function monthIndex(m: string) {
  const [y, mo] = m.split('-').map(Number);
  return y * 12 + (mo - 1);
}

function indexMonth(i: number) {
  const y = Math.floor(i / 12);
  const mo = (i % 12) + 1;
  return `${y}-${String(mo).padStart(2, '0')}`;
}

/**
 * All occurrence dates of a bill within [floorDate, ceilDate]. Steps back
 * from nextDate for history (manual bills' nextDate can be stale or in the
 * past) and forward for the future.
 */
export function fundOccurrences(
  bill: FundBillRef,
  floorDate: string,
  ceilDate: string,
): string[] {
  const out: string[] = [];
  let d = bill.nextDate;
  let guard = 0;
  while (d > floorDate && guard++ < 3000) {
    d = prevStepDate(d, bill.frequency, bill.avgDays, bill.anchorDay);
  }
  guard = 0;
  while (d <= ceilDate && guard++ < 3000) {
    if (d >= floorDate) out.push(d);
    d = stepDate(d, bill.frequency, bill.avgDays, bill.anchorDay);
  }
  return out;
}

/** First occurrence on/after `${month}-01`, or null. */
function obligationFor(
  occs: string[],
  month: string,
): { date: string; monthsLeft: number } | null {
  const threshold = `${month}-01`;
  const date = occs.find((o) => o >= threshold);
  if (!date) return null;
  return {
    date,
    monthsLeft: monthIndex(date.slice(0, 7)) - monthIndex(month) + 1,
  };
}

/**
 * Pure fund math. Contributions accrue for every month from fundStart
 * through `month` (inclusive); spending in the fund's category over the
 * same months draws the balance down.
 *
 * Manual mode contributes `fundMonthly` each month. Auto mode derives the
 * contribution as the needed projection: (bill amount - saved so far) /
 * months until the bill's next occurrence, recomputed sequentially so it
 * self-corrects on overspend, mid-cycle draws and price changes.
 */
export function fundView(
  c: FundCategory,
  spendByMonth: Map<string, number>,
  month: string,
  bills: FundBillRef[] = [],
): FundView {
  const mode: 'manual' | 'auto' = c.fundMode === 'auto' ? 'auto' : 'manual';
  const linkedBills: FundBillView[] = bills.map((b) => ({
    id: b.id,
    name: b.name,
    nextDate: b.nextDate,
    amount: b.amount,
  }));
  const start =
    c.fundStart && MONTH_RE.test(c.fundStart) ? c.fundStart : month;
  const months = monthRange(start, month);
  const bill = bills.length === 1 ? bills[0] : null;
  const amount = bill?.amount ?? 0;

  let warning: string | null = null;
  if (mode === 'auto') {
    if (bills.length === 0) warning = 'no-bill';
    else if (!bill) warning = 'multi-bill';
    else if (amount <= 0) warning = 'no-amount';
  }

  // Occurrence schedule, needed by auto mode and by the manual-mode
  // suggestion when exactly one bill is linked.
  let occs: string[] = [];
  if (bill && amount > 0 && months.length > 0) {
    const floor = `${start}-01`;
    const ceilMonth = indexMonth(monthIndex(month) + 14);
    const ceilDate = `${ceilMonth}-${String(daysInMonth(ceilMonth)).padStart(2, '0')}`;
    occs = fundOccurrences(bill, floor, ceilDate);
  }

  let saved = 0;
  let contributions = 0;
  let spent = 0;
  let monthlyContribution = 0;
  let suggestedMonthly: number | null = null;
  for (const m of months) {
    const spend = spendByMonth.get(m) ?? 0;
    spent += spend;
    let contrib = 0;
    if (fundActiveIn(c, m)) {
      if (mode === 'manual') {
        contrib = c.fundMonthly ?? 0;
      } else if (!warning) {
        const ob = obligationFor(occs, m);
        if (ob) {
          const remaining = amount - saved;
          contrib =
            ob.monthsLeft <= 1
              ? Math.max(0, remaining)
              : Math.max(0, Math.round(remaining / ob.monthsLeft));
        }
      }
    }
    if (m === month) {
      monthlyContribution = contrib;
      if (mode === 'manual' && bill && amount > 0) {
        const ob = obligationFor(occs, m);
        if (ob) {
          const remaining = amount - saved;
          suggestedMonthly =
            ob.monthsLeft <= 1
              ? Math.max(0, remaining)
              : Math.max(0, Math.round(remaining / ob.monthsLeft));
        }
      }
    }
    saved += contrib - spend;
    contributions += contrib;
  }

  return {
    categoryId: c.id,
    name: c.name,
    icon: c.icon,
    color: c.color,
    saved,
    spent,
    contributions,
    monthlyContribution,
    suggestedMonthly,
    mode,
    target: mode === 'auto' ? (bill?.amount ?? null) : (c.fundTarget ?? null),
    fundStart: c.fundStart ?? null,
    linkedBills,
    warning,
  };
}

/** Whether the fund's monthly contribution counts toward `month`'s budget. */
export function fundActiveIn(c: FundCategory, month: string) {
  return !c.fundStart || c.fundStart <= month;
}

async function computeFunds(
  fundCats: FundCategory[],
  month: string,
  billsByFund: Map<string, FundBillRef[]>,
): Promise<{ funds: FundView[]; prevMonthSpend: number }> {
  const fundIds = new Set(fundCats.map((c) => c.id));
  const needed = new Set<string>();
  for (const c of fundCats) {
    const start =
      c.fundStart && MONTH_RE.test(c.fundStart) ? c.fundStart : month;
    if (start > month) continue;
    for (const m of monthRange(start, month)) needed.add(m);
  }
  const spendByFund = new Map<string, Map<string, number>>();
  if (needed.size > 0) {
    const rows = await txnRowsForMonths([...needed].sort());
    for (const t of rows as unknown as TxnLike[]) {
      if (t.ignore === 'everything') continue;
      const parts: { categoryId: string; amount: number }[] =
        Array.isArray(t.splits) && t.splits.length > 0
          ? t.splits
          : [{ categoryId: t.categoryId, amount: t.amount }];
      const mk = t.date.slice(0, 7);
      for (const p of parts) {
        if (!fundIds.has(p.categoryId)) continue;
        const m = spendByFund.get(p.categoryId) ?? new Map<string, number>();
        m.set(mk, (m.get(mk) ?? 0) + p.amount);
        spendByFund.set(p.categoryId, m);
      }
    }
  }
  // Fund spend during the previous month — last month's draws are what the
  // monthly settlement nets against this month's contributions.
  const prevMonth = shiftMonth(month, -1);
  let prevMonthSpend = 0;
  const funds = fundCats.map((c) => {
    const byMonth = spendByFund.get(c.id);
    prevMonthSpend += byMonth?.get(prevMonth) ?? 0;
    return fundView(
      c,
      byMonth ?? new Map(),
      month,
      billsByFund.get(c.id) ?? [],
    );
  });
  return { funds, prevMonthSpend };
}

// ---------- API ----------

export async function getBudgets(month: string) {
  if (!MONTH_RE.test(month)) throw new BudgetError('month must be YYYY-MM');
  const [records, cats, monthRows, prevRows, recurRows] = await Promise.all([
    loadBudgetRecords(),
    listCategories(),
    queryAll(`TXN#${month}`),
    queryAll(`TXN#${shiftMonth(month, -1)}`),
    queryAll('RECUR'),
  ]);

  // Hidden (deleted) categories are treated as nonexistent here: no budget
  // row, no spend attribution, no fund contribution.
  const catList = (cats as unknown as Category[]).filter((c) => !c.hidden);
  const catById = new Map(catList.map((c) => [c.id, c] as const));
  const catGroup = new Map(catList.map((c) => [c.id, c.group] as const));

  const txns = monthRows as unknown as TxnLike[];
  const { spent, budgetSpent } = spendByCategory(txns, catGroup, 'budget');

  // Fund categories: their spending is paid from fund savings, not the
  // monthly budget — drop it from budgetSpent (it still shows in `spent`).
  const fundCats = catList.filter(isFundCat);
  const fundIds = new Set(fundCats.map((c) => c.id));
  for (const id of fundIds) budgetSpent.delete(id);
  // Bills linked to funds drive auto contributions and suggestions.
  const billsByFund = new Map<string, FundBillRef[]>();
  for (const r of recurRows as Record<string, unknown>[]) {
    const fid = r.fundCategoryId;
    if (typeof fid !== 'string' || !fid) continue;
    if (r.dismissed === true || r.active === false || r.kind === 'inflow') {
      continue;
    }
    const nextDate = String(r.nextDate ?? '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(nextDate)) continue;
    const freq = String(r.frequency ?? 'unknown') as RecFrequency;
    const list = billsByFund.get(fid) ?? [];
    list.push({
      id: String(r.id ?? r.SK ?? ''),
      name: String(r.name ?? 'Bill'),
      amount: typeof r.amount === 'number' ? r.amount : 0,
      frequency: freq,
      avgDays: typeof r.avgDays === 'number' ? r.avgDays : null,
      anchorDay: typeof r.anchorDay === 'number' ? r.anchorDay : null,
      nextDate,
    });
    billsByFund.set(fid, list);
  }

  const { funds, prevMonthSpend: prevFundSpend } = fundCats.length
    ? await computeFunds(fundCats, month, billsByFund)
    : { funds: [] as FundView[], prevMonthSpend: 0 };
  // This month's gross set-aside (part of the budget limit) and the net cash
  // movement it implies once last month's fund draws are settled.
  const setAside = funds.reduce((t, f) => t + f.monthlyContribution, 0);
  const netTransfer = setAside - prevFundSpend;

  // Actual income this month: income-group transactions are stored negative
  // (money in), so income = -sum.
  let incomeActual = 0;
  for (const t of txns) {
    if (t.ignore === 'everything') continue;
    const parts =
      Array.isArray(t.splits) && t.splits.length > 0
        ? t.splits
        : [{ categoryId: t.categoryId, amount: t.amount }];
    for (const p of parts) {
      if (catGroup.get(p.categoryId) === 'income') incomeActual -= p.amount;
    }
  }

  // Group spend: bills = every category in the bills group.
  const groupSpend = (group: Category['group'], map: Map<string, number>) => {
    let total = 0;
    for (const [id, v] of map) {
      if (catGroup.get(id) === group) total += v;
    }
    return total;
  };

  const rows: {
    key: string;
    categoryId: string | null;
    name: string;
    group: Category['group'];
    icon: string | null;
    color: string | null;
    limit: number | null;
    spent: number;
    budgetSpent: number;
    left: number | null;
  }[] = [];

  // Bills: one row covering the whole bills group.
  const billsLimit = effective(records, BILLS_KEY, month);
  const billsSpent = groupSpend('bills', spent);
  const billsBudget = groupSpend('bills', budgetSpent);
  rows.push({
    key: BILLS_KEY,
    categoryId: null,
    name: 'Bills and utilities',
    group: 'bills',
    icon: 'receipt',
    color: '#F0B54D',
    limit: billsLimit,
    spent: billsSpent,
    budgetSpent: billsBudget,
    left: billsLimit === null ? null : billsLimit - billsBudget,
  });

  // Spending categories: one row each (sorted by name).
  const spendingCats = catList
    .filter((c) => c.group === 'spending' && !fundIds.has(c.id))
    .sort((a, b) => a.name.localeCompare(b.name));
  for (const c of spendingCats) {
    const lim = effective(records, c.id, month);
    const sp = spent.get(c.id) ?? 0;
    const bsp = budgetSpent.get(c.id) ?? 0;
    rows.push({
      key: c.id,
      categoryId: c.id,
      name: c.name,
      group: c.group,
      icon: c.icon,
      color: c.color,
      limit: lim,
      spent: sp,
      budgetSpent: bsp,
      left: lim === null ? null : lim - bsp,
    });
  }

  // Total budget = category limits + this month's fund contributions.
  const totalLimit =
    rows.reduce((t, r) => t + (r.limit ?? 0), 0) + setAside;
  const hasLimit = rows.some((r) => r.limit !== null) || setAside > 0;
  const totalSpent = rows.reduce((t, r) => t + r.spent, 0);
  const totalBudget = rows.reduce((t, r) => t + r.budgetSpent, 0);
  const income = effective(records, INCOME_KEY, month);

  // Cumulative daily spend (all in-scope spend, not just budget scope) for
  // the Home chart, plus last month's same-point total for comparison.
  const byDay = new Map<string, number>();
  for (const t of txns) {
    if (t.ignore === 'everything') continue;
    const parts =
      Array.isArray(t.splits) && t.splits.length > 0
        ? t.splits
        : [{ categoryId: t.categoryId, amount: t.amount }];
    for (const p of parts) {
      if (catGroup.get(p.categoryId) !== 'bills' && catGroup.get(p.categoryId) !== 'spending') {
        continue;
      }
      byDay.set(t.date, (byDay.get(t.date) ?? 0) + p.amount);
    }
  }
  const days: { date: string; cumulative: number }[] = [];
  let cum = 0;
  const dim = daysInMonth(month);
  for (let d = 1; d <= dim; d++) {
    const date = `${month}-${String(d).padStart(2, '0')}`;
    cum += byDay.get(date) ?? 0;
    days.push({ date, cumulative: cum });
  }

  // Last month cumulative through the same day-of-month (or its last day).
  const prevMonth = shiftMonth(month, -1);
  const today = todayNY();
  const mtdDay = today.startsWith(month) ? Number(today.slice(8, 10)) : dim;
  const prevDim = daysInMonth(prevMonth);
  const prevCutoff = Math.min(mtdDay, prevDim);
  const prevCum = (prevRows as unknown as TxnLike[]).reduce((t, r) => {
    if (r.date > `${prevMonth}-${String(prevCutoff).padStart(2, '0')}`) return t;
    if (r.ignore === 'everything') return t;
    const parts =
      Array.isArray(r.splits) && r.splits.length > 0
        ? r.splits
        : [{ categoryId: r.categoryId, amount: r.amount }];
    return (
      t +
      parts
        .filter(
          (p) =>
            catGroup.get(p.categoryId) === 'bills' ||
            catGroup.get(p.categoryId) === 'spending',
        )
        .reduce((s, p) => s + p.amount, 0)
    );
  }, 0);

  return {
    month,
    income,
    incomeActual,
    daysLeft: today.startsWith(month)
      ? Math.max(1, dim - Number(today.slice(8, 10)) + 1)
      : 0,
    categories: rows,
    funds,
    totals: {
      limit: totalLimit,
      spent: totalSpent,
      budgetSpent: totalBudget,
      left: hasLimit ? totalLimit - totalBudget : null,
      income,
      leftForSavings: income === null ? null : income - totalLimit,
      setAside,
      prevFundSpend,
      netTransfer,
    },
    days,
    prevSpentMTD: prevCum,
  };
}

export async function putBudgets(month: string, body: Record<string, unknown>) {
  if (!MONTH_RE.test(month)) throw new BudgetError('month must be YYYY-MM');

  const cats = (await listCategories()) as unknown as Category[];
  const validKeys = new Set<string>([BILLS_KEY, INCOME_KEY]);
  for (const c of cats) {
    if (c.group === 'spending' || c.group === 'bills') validKeys.add(c.id);
  }

  const toCents = (v: unknown): number | null => {
    if (v === null || v === undefined || v === '') return null;
    const n = typeof v === 'number' ? v : parseFloat(String(v));
    if (!Number.isFinite(n) || n < 0) {
      throw new BudgetError('amounts must be non-negative numbers');
    }
    return Math.round(n * 100);
  };

  const writes: { key: string; amount: number | null }[] = [];

  if (body.income !== undefined) {
    const amount = toCents(body.income);
    writes.push({ key: INCOME_KEY, amount });
  }
  const limits = body.limits;
  if (limits !== undefined) {
    if (typeof limits !== 'object' || limits === null || Array.isArray(limits)) {
      throw new BudgetError('limits must be an object');
    }
    for (const [key, v] of Object.entries(limits as Record<string, unknown>)) {
      if (!validKeys.has(key)) throw new BudgetError(`unknown budget key ${key}`);
      writes.push({ key, amount: toCents(v) });
    }
  }
  if (writes.length === 0) throw new BudgetError('nothing to update');

  for (const w of writes) {
    const sk = skFor(w.key, month);
    if (w.amount === null) {
      await deleteItem(BUDGET_PK, sk);
    } else {
      const existing = await getItem(BUDGET_PK, sk);
      await putItem({
        PK: BUDGET_PK,
        SK: sk,
        key: w.key,
        month,
        amount: w.amount,
        updatedAt: now(),
        createdAt: (existing?.createdAt as string) ?? now(),
      });
    }
  }
  return getBudgets(month);
}
