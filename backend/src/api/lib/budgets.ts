import { deleteItem, getItem, putItem, queryAll } from './db.js';
import { listCategories, type Category } from './categories.js';
import { now, todayNY, txnRowsForMonths } from './transactions.js';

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
  fundTarget?: number | null;
  fundMonthly?: number | null;
  fundStart?: string | null;
}

export function isFundCat(c: Category): c is FundCategory {
  return (c as FundCategory).fund === true;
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
  monthlyContribution: number; // cents
  target: number | null; // cents
  fundStart: string | null; // YYYY-MM
}

/**
 * Pure fund math: contributions accrue for every month from fundStart
 * through `month` (inclusive); spending in the fund's category over the
 * same months draws the balance down.
 */
export function fundView(
  c: FundCategory,
  spendByMonth: Map<string, number>,
  month: string,
): FundView {
  const start =
    c.fundStart && MONTH_RE.test(c.fundStart) ? c.fundStart : month;
  const months = monthRange(start, month);
  const monthly = c.fundMonthly ?? 0;
  const contributions = months.length * monthly;
  let spent = 0;
  for (const m of months) spent += spendByMonth.get(m) ?? 0;
  return {
    categoryId: c.id,
    name: c.name,
    icon: c.icon,
    color: c.color,
    saved: contributions - spent,
    spent,
    contributions,
    monthlyContribution: monthly,
    target: c.fundTarget ?? null,
    fundStart: c.fundStart ?? null,
  };
}

/** Whether the fund's monthly contribution counts toward `month`'s budget. */
export function fundActiveIn(c: FundCategory, month: string) {
  return !c.fundStart || c.fundStart <= month;
}

async function computeFunds(fundCats: FundCategory[], month: string) {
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
  return fundCats.map((c) =>
    fundView(c, spendByFund.get(c.id) ?? new Map(), month),
  );
}

// ---------- API ----------

export async function getBudgets(month: string) {
  if (!MONTH_RE.test(month)) throw new BudgetError('month must be YYYY-MM');
  const [records, cats, monthRows, prevRows] = await Promise.all([
    loadBudgetRecords(),
    listCategories(),
    queryAll(`TXN#${month}`),
    queryAll(`TXN#${shiftMonth(month, -1)}`),
  ]);

  const catList = cats as unknown as Category[];
  const catById = new Map(catList.map((c) => [c.id, c] as const));
  const catGroup = new Map(catList.map((c) => [c.id, c.group] as const));

  const txns = monthRows as unknown as TxnLike[];
  const { spent, budgetSpent } = spendByCategory(txns, catGroup, 'budget');

  // Fund categories: their spending is paid from fund savings, not the
  // monthly budget — drop it from budgetSpent (it still shows in `spent`).
  const fundCats = catList.filter(isFundCat);
  const fundIds = new Set(fundCats.map((c) => c.id));
  for (const id of fundIds) budgetSpent.delete(id);
  const funds = fundCats.length
    ? await computeFunds(fundCats, month)
    : ([] as FundView[]);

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
  const fundContribution = fundCats.reduce(
    (t, c) => t + (fundActiveIn(c, month) ? (c.fundMonthly ?? 0) : 0),
    0,
  );
  const totalLimit =
    rows.reduce((t, r) => t + (r.limit ?? 0), 0) + fundContribution;
  const hasLimit = rows.some((r) => r.limit !== null) || fundContribution > 0;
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
