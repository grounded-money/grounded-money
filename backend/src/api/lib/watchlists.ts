import { randomBytes } from 'node:crypto';
import { deleteItem, getItem, putItem, queryAll } from './db.js';
import { monthKey, partsOf, txnSpendAmount } from './spending.js';
import { todayNY, txnRowsForMonths } from './transactions.js';
import { listCategories, type Category } from './categories.js';

export class WatchError extends Error {}

interface WatchRecord {
  PK: string;
  SK: string;
  id: string;
  type: 'merchant' | 'category';
  value: string; // merchant match text or categoryId
  label: string;
  createdAt: string;
}

async function listRecords(): Promise<WatchRecord[]> {
  const rows = await queryAll('WATCH');
  return rows
    .filter((r) => typeof r.SK === 'string' && !r.SK.startsWith('#'))
    .map((r) => r as unknown as WatchRecord);
}

function merchantHaystack(t: Record<string, unknown>) {
  return [t.name, t.customName, t.merchantName, t.description]
    .filter(Boolean)
    .map((v) => String(v).toLowerCase())
    .join('\n');
}

/** Whether a transaction matches a watch, regardless of spend amount. */
function watchMatches(
  w: WatchRecord,
  t: Record<string, unknown>,
): boolean {
  if ((t.ignore as string | undefined) === 'everything') return false;
  if (w.type === 'category') {
    const typed = t as unknown as Parameters<typeof txnSpendAmount>[0];
    return partsOf(typed).some((p) => p.categoryId === w.value);
  }
  return merchantHaystack(t).includes(w.value.toLowerCase());
}

function matchesWatch(
  w: WatchRecord,
  t: Record<string, unknown>,
  catGroup: Map<string, Category['group']>,
): number {
  // Returns the transaction's in-scope spend when it matches, else 0.
  if (!watchMatches(w, t)) return 0;
  const typed = t as unknown as Parameters<typeof txnSpendAmount>[0];
  if (w.type === 'category') {
    return partsOf(typed)
      .filter((p) => p.categoryId === w.value)
      .reduce((s, p) => s + p.amount, 0);
  }
  return txnSpendAmount(typed, catGroup, true);
}

const SERIES_MONTHS = 6;

export async function listWatchlists() {
  const today = todayNY();
  const curMonth = monthKey(today);

  // Series covers the last 6 calendar months including the current one —
  // only those partitions need to be read.
  const seriesMonths: string[] = [];
  for (let i = SERIES_MONTHS - 1; i >= 0; i--) {
    const [y, m] = curMonth.split('-').map(Number);
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    seriesMonths.push(
      `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`,
    );
  }

  const [records, rows, cats] = await Promise.all([
    listRecords(),
    txnRowsForMonths(seriesMonths),
    listCategories(),
  ]);
  const catList = cats as unknown as Category[];
  const catGroup = new Map(catList.map((c) => [c.id, c.group] as const));
  const txns = rows as unknown as Record<string, unknown>[];

  return records.map((w) => {
    const byMonth = new Map<string, number>(seriesMonths.map((m) => [m, 0]));
    let thisMonth = 0;
    for (const t of txns) {
      const mk = monthKey(t.date as string);
      if (!byMonth.has(mk)) continue;
      const amt = matchesWatch(w, t, catGroup);
      if (amt === 0) continue;
      byMonth.set(mk, (byMonth.get(mk) ?? 0) + amt);
      if (mk === curMonth) thisMonth += amt;
    }
    const series = seriesMonths.map((month) => ({
      month,
      amount: byMonth.get(month) ?? 0,
    }));
    const total = series.reduce((s, p) => s + p.amount, 0);
    const monthlyAvg = Math.round(total / SERIES_MONTHS);
    const { PK: _p, SK: _s, ...rest } = w;
    return { ...rest, thisMonth, monthlyAvg, series };
  });
}

export async function createWatchlist(body: Record<string, unknown>) {
  const type = body.type === 'category' ? 'category' : 'merchant';
  const value = String(body.value ?? '').trim();
  if (!value) throw new WatchError('value is required');

  let label = value;
  if (type === 'category') {
    const cats = (await listCategories()) as unknown as Category[];
    const cat = cats.find((c) => c.id === value);
    if (!cat) throw new WatchError('Unknown category');
    label = cat.name;
  } else if (value.length > 80) {
    throw new WatchError('merchant text is too long');
  }

  // One watch per merchant/category.
  const existing = await listRecords();
  const dup = existing.find((w) => w.type === type && w.value === value);
  if (dup) {
    const { PK: _p, SK: _s, ...rest } = dup;
    return rest;
  }

  const id = `w-${randomBytes(4).toString('hex')}`;
  const rec: WatchRecord = {
    PK: 'WATCH',
    SK: id,
    id,
    type,
    value,
    label,
    createdAt: new Date().toISOString(),
  };
  await putItem(rec as unknown as Record<string, unknown>);
  const { PK: _p, SK: _s, ...rest } = rec;
  return rest;
}

/** Transactions matching a watch within one month (YYYY-MM). */
export async function watchlistTransactions(id: string, month: string) {
  const rec = await getItem('WATCH', id);
  if (!rec || String(rec.SK).startsWith('#')) {
    throw new WatchError('Watch list not found');
  }
  if (!/^\d{4}-\d{2}$/.test(month)) {
    throw new WatchError('month must be YYYY-MM');
  }
  const w = rec as unknown as WatchRecord;
  const rows = await txnRowsForMonths([month]);
  const txns = (rows as unknown as Record<string, unknown>[])
    .filter((t) => watchMatches(w, t))
    .sort((a, b) => String(b.SK).localeCompare(String(a.SK)))
    .map((r) => {
      const { PK: _p, SK: _s, ...rest } = r;
      return rest;
    });
  return { transactions: txns, total: txns.length };
}

export async function deleteWatchlist(id: string) {
  const rec = await getItem('WATCH', id);
  if (!rec) throw new WatchError('Watch list not found');
  await deleteItem('WATCH', id);
  return { ok: true };
}
