import { randomBytes } from 'node:crypto';
import { plaid } from './plaid.js';
import { getAccessToken, listItems } from './plaiddata.js';
import { categoryIdForPfc, listCategories } from './categories.js';
import { getItem, putItem, queryAll, updateItem } from './db.js';
import { allTxnRows, todayNY, txnSK } from './transactions.js';

/**
 * Recurring bills and paydays.
 *
 * Storage: PK 'RECUR', SK = record id. Plaid streams are keyed
 * `plaid:{stream_id}`; manual bills `m-{ts}-{rand}`. User edits live in
 * `amount`/`nextDate`/`name` with `userEdited` marking which fields the user
 * owns — sync refreshes the plaid* shadow fields and only recomputes the
 * effective fields the user hasn't touched. `dismissed` ("not recurring")
 * persists across syncs and refreshes.
 */

export type RecFrequency =
  | 'weekly'
  | 'biweekly'
  | 'semimonthly'
  | 'monthly'
  | 'bimonthly'
  | 'quarterly'
  | 'biannual'
  | 'yearly'
  | 'unknown';

export type RecKind = 'outflow' | 'inflow';

export class RecError extends Error {}

const PLAID_PK = 'RECUR';
const SETTINGS_PK = 'SETTINGS';
const SETTINGS_SK = 'main';

const FREQ_MAP: Record<string, RecFrequency> = {
  WEEKLY: 'weekly',
  BIWEEKLY: 'biweekly',
  SEMI_MONTHLY: 'semimonthly',
  MONTHLY: 'monthly',
  BI_MONTHLY: 'bimonthly',
  QUARTERLY: 'quarterly',
  SEMI_ANNUALLY: 'biannual',
  ANNUALLY: 'yearly',
};

export const REC_FREQUENCIES: RecFrequency[] = [
  'weekly',
  'biweekly',
  'semimonthly',
  'monthly',
  'bimonthly',
  'quarterly',
  'biannual',
  'yearly',
];

export const FREQ_LABELS: Record<RecFrequency, string> = {
  weekly: 'Weekly',
  biweekly: 'Every 2 weeks',
  semimonthly: 'Twice a month',
  monthly: 'Monthly',
  bimonthly: 'Every 2 months',
  quarterly: 'Every 3 months',
  biannual: 'Every 6 months',
  yearly: 'Yearly',
  unknown: 'Recurring',
};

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

function addMonths(d: string, n: number, dom: number) {
  const dt = parseDate(d);
  const total = dt.getUTCFullYear() * 12 + dt.getUTCMonth() + n;
  const y = Math.floor(total / 12);
  const m = (total % 12) + 1;
  const dim = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${y}-${String(m).padStart(2, '0')}-${String(Math.min(dom, dim)).padStart(2, '0')}`;
}

/**
 * Advance a date by one frequency step. `anchorDay` preserves the original
 * day-of-month for monthly/yearly bills so Jan 31 -> Feb 28 -> Mar 31 rather
 * than drifting to the 28th forever.
 */
export function stepDate(
  date: string,
  freq: RecFrequency,
  avgDays?: number | null,
  anchorDay?: number | null,
): string {
  const dt = parseDate(date);
  const dom = anchorDay ?? dt.getUTCDate();
  switch (freq) {
    case 'weekly':
      return addDays(date, 7);
    case 'biweekly':
      return addDays(date, 14);
    case 'semimonthly':
      return addDays(date, 15);
    case 'bimonthly':
      return addMonths(date, 2, dom);
    case 'quarterly':
      return addMonths(date, 3, dom);
    case 'biannual':
      return addMonths(date, 6, dom);
    case 'yearly':
      return addMonths(date, 12, dom);
    case 'monthly':
      return addMonths(date, 1, dom);
    case 'unknown':
    default: {
      const days = avgDays && avgDays > 0 ? Math.round(avgDays) : 30;
      return addDays(date, days);
    }
  }
}

/** First occurrence on or after `floor`. */
export function rollForward(
  date: string,
  freq: RecFrequency,
  avgDays: number | null | undefined,
  floor: string,
  anchorDay?: number | null,
): string {
  let d = date;
  let guard = 0;
  while (d < floor && guard++ < 400) {
    d = stepDate(d, freq, avgDays, anchorDay);
  }
  return d;
}

/** Step one interval backward (negative deltas; addMonths/addDays support them). */
export function prevStepDate(
  date: string,
  freq: RecFrequency,
  avgDays?: number | null,
  anchorDay?: number | null,
): string {
  const dt = parseDate(date);
  const dom = anchorDay ?? dt.getUTCDate();
  switch (freq) {
    case 'weekly':
      return addDays(date, -7);
    case 'biweekly':
      return addDays(date, -14);
    case 'semimonthly':
      return addDays(date, -15);
    case 'bimonthly':
      return addMonths(date, -2, dom);
    case 'quarterly':
      return addMonths(date, -3, dom);
    case 'biannual':
      return addMonths(date, -6, dom);
    case 'yearly':
      return addMonths(date, -12, dom);
    case 'monthly':
      return addMonths(date, -1, dom);
    case 'unknown':
    default: {
      const days = avgDays && avgDays > 0 ? Math.round(avgDays) : 30;
      return addDays(date, -days);
    }
  }
}

/** Average days between charges, for display and unknown-frequency stepping. */
export function avgDaysFor(freq: RecFrequency, avgDays?: number | null) {
  if (avgDays && avgDays > 0) return avgDays;
  switch (freq) {
    case 'weekly':
      return 7;
    case 'biweekly':
      return 14;
    case 'semimonthly':
      return 15.25;
    case 'monthly':
      return 30.44;
    case 'bimonthly':
      return 60.88;
    case 'quarterly':
      return 91.31;
    case 'biannual':
      return 182.62;
    case 'yearly':
      return 365.25;
    default:
      return 30.44;
  }
}

/** Cents per month / per year equivalents for the All list. */
export function monthlyEquivalent(
  amountCents: number,
  freq: RecFrequency,
  avgDays?: number | null,
) {
  switch (freq) {
    case 'weekly':
      return Math.round((amountCents * 52) / 12);
    case 'biweekly':
      return Math.round((amountCents * 26) / 12);
    case 'semimonthly':
      return amountCents * 2;
    case 'bimonthly':
      return Math.round(amountCents / 2);
    case 'quarterly':
      return Math.round(amountCents / 3);
    case 'biannual':
      return Math.round(amountCents / 6);
    case 'yearly':
      return Math.round(amountCents / 12);
    case 'unknown': {
      const days = avgDaysFor(freq, avgDays);
      return Math.round((amountCents * 30.44) / days);
    }
    case 'monthly':
    default:
      return amountCents;
  }
}

export function yearlyTotal(
  amountCents: number,
  freq: RecFrequency,
  avgDays?: number | null,
) {
  switch (freq) {
    case 'weekly':
      return amountCents * 52;
    case 'biweekly':
      return amountCents * 26;
    case 'semimonthly':
      return amountCents * 24;
    case 'bimonthly':
      return amountCents * 6;
    case 'quarterly':
      return amountCents * 4;
    case 'biannual':
      return amountCents * 2;
    case 'yearly':
      return amountCents;
    case 'unknown': {
      const days = avgDaysFor(freq, avgDays);
      return Math.round((amountCents * 365.25) / days);
    }
    case 'monthly':
    default:
      return amountCents * 12;
  }
}

/** A price increase is a newest charge at least $0.50 above the previous. */
export function priceIncrease(
  previousCents: number | null | undefined,
  lastCents: number | null | undefined,
) {
  if (previousCents == null || lastCents == null) return null;
  const diff = lastCents - previousCents;
  return diff >= 50 ? { from: previousCents, to: lastCents, diff } : null;
}

// ---------- plaid stream sync ----------

interface PlaidStream {
  stream_id: string;
  account_id?: string;
  description?: string;
  merchant_name?: string | null;
  frequency?: string;
  average_days_apart?: number;
  predicted_next_date?: string | null;
  last_date?: string;
  first_date?: string;
  is_active?: boolean;
  status?: string;
  personal_finance_category_primary?: string;
  personal_finance_category?: { primary?: string | null } | null;
  transaction_ids?: string[];
  last_amount?: { amount?: number | null } | null;
  average_amount?: { amount?: number | null } | null;
}

function streamAmount(stream: PlaidStream): number | null {
  const a = stream.last_amount?.amount ?? stream.average_amount?.amount;
  // Plaid reports outflows positive and inflows negative; store magnitude.
  return typeof a === 'number' && Number.isFinite(a)
    ? Math.round(Math.abs(a) * 100)
    : null;
}

function streamPfc(stream: PlaidStream): string | null {
  return (
    stream.personal_finance_category_primary ??
    stream.personal_finance_category?.primary ??
    null
  );
}

/** Skip streams that are really transfers/card payments to ourselves. */
function keepStream(stream: PlaidStream, excludedCatIds: Set<string>): boolean {
  const pfc = streamPfc(stream);
  if (!pfc) return true;
  return !excludedCatIds.has(categoryIdForPfc(pfc));
}

async function txnRecordById(
  id: string,
): Promise<Record<string, unknown> | null> {
  const ptr = await getItem(`TID#${id}`, '-');
  if (!ptr?.month || !ptr?.date) return null;
  const rec = await getItem(`TXN#${ptr.month}`, txnSK(ptr.date as string, id));
  return (rec as Record<string, unknown> | undefined) ?? null;
}

async function txnInfoById(
  id: string,
): Promise<{ amount: number; categoryId: string | null } | null> {
  const rec = await txnRecordById(id);
  if (!rec || typeof rec.amount !== 'number') return null;
  return {
    amount: rec.amount,
    categoryId: typeof rec.categoryId === 'string' ? rec.categoryId : null,
  };
}

/**
 * Pull /transactions/recurring/get for one item and upsert RECUR records.
 * Streams missing from the response are marked inactive; user edits and
 * dismissals always win.
 */
export async function syncItemRecurring(
  itemId: string,
  accessToken?: string | null,
) {
  const token = accessToken ?? (await getAccessToken(itemId));
  if (!token) return { ok: false as const, error: 'Connection not found' };
  const api = await plaid();
  const [res, cats] = await Promise.all([
    api.transactions.getRecurring({ access_token: token }),
    listCategories(),
  ]);
  const excludedCatIds = new Set(
    (cats as { id: string; group: string }[])
      .filter((c) => c.group === 'excluded')
      .map((c) => c.id),
  );
  const catGroup = new Map(
    (cats as { id: string; group: string }[]).map((c) => [c.id, c.group] as const),
  );

  const today = todayNY();
  const seen = new Set<string>();
  const upserts: Promise<void>[] = [];
  const priceChanges: { id: string; name: string; from: number; to: number }[] = [];

  const streams: { kind: RecKind; s: PlaidStream }[] = [
    ...(res.outflow_streams ?? []).map((s) => ({
      kind: 'outflow' as const,
      s: s as unknown as PlaidStream,
    })),
    ...(res.inflow_streams ?? []).map((s) => ({
      kind: 'inflow' as const,
      s: s as unknown as PlaidStream,
    })),
  ];

  for (const { kind, s } of streams) {
    if (!s.stream_id || !keepStream(s, excludedCatIds)) continue;
    seen.add(s.stream_id);
    const id = `plaid:${s.stream_id}`;
    const freq: RecFrequency = FREQ_MAP[s.frequency ?? ''] ?? 'unknown';
    const avgDays =
      typeof s.average_days_apart === 'number' ? s.average_days_apart : null;
    const plaidAmount = streamAmount(s);
    const lastDate = s.last_date ?? s.first_date ?? today;
    const name =
      (s.merchant_name ?? '').trim() ||
      (s.description ?? '').trim() ||
      'Recurring charge';
    const active = s.is_active !== false && s.status !== 'TOMBSTONED';

    upserts.push(
      (async () => {
        const existing = (await getItem(PLAID_PK, id)) as
          | Record<string, unknown>
          | undefined;
        const anchorDay =
          (typeof existing?.anchorDay === 'number'
            ? (existing.anchorDay as number)
            : null) ?? Number(lastDate.slice(8, 10));
        const plaidNextDate = rollForward(
          s.predicted_next_date ??
            stepDate(lastDate, freq, avgDays, anchorDay),
          freq,
          avgDays,
          today,
          anchorDay,
        );
        const userEdited = new Set<string>(
          (existing?.userEdited as string[] | undefined) ?? [],
        );
        const amount = userEdited.has('amount')
          ? (existing?.amount as number)
          : (plaidAmount ?? (existing?.amount as number | undefined) ?? 0);
        const nextDate = userEdited.has('nextDate')
          ? (existing?.nextDate as string)
          : plaidNextDate;
        const recName = userEdited.has('name')
          ? (existing?.name as string)
          : name;

        // Price change: newest vs previous charge amounts. The newest
        // transaction's category also tells us whether this stream settles a
        // card/loan balance (excluded group) rather than being a bill.
        let lastAmount = existing?.lastAmount as number | null | undefined;
        let previousAmount = existing?.previousAmount as
          | number
          | null
          | undefined;
        let balancePayment = existing?.balancePayment === true;
        const txnIds = (s.transaction_ids ?? []).slice(-2);
        if (txnIds.length > 0) {
          const infos = await Promise.all(txnIds.map((tid) => txnInfoById(tid)));
          const newest = infos[infos.length - 1];
          const prev = infos.length === 2 ? infos[0] : null;
          if (newest?.amount !== null && newest?.amount !== undefined) {
            lastAmount = Math.abs(newest.amount);
            previousAmount =
              prev?.amount !== null && prev?.amount !== undefined
                ? Math.abs(prev.amount)
                : null;
          }
          if (newest?.categoryId) {
            balancePayment = catGroup.get(newest.categoryId) === 'excluded';
          }
        }

        // Alert on a price increase vs the previously newest charge. The
        // SENT dedupe in alerts.ts keeps this to one message per amount.
        const prevCharge = (existing?.lastAmount ??
          existing?.previousAmount) as number | null | undefined;
        const increase = priceIncrease(prevCharge ?? null, lastAmount ?? null);
        if (increase && active) {
          priceChanges.push({
            id,
            name: recName,
            from: increase.from,
            to: increase.to,
          });
        }

        await putItem({
          PK: PLAID_PK,
          SK: id,
          id,
          kind,
          name: recName,
          merchantName: s.merchant_name ?? null,
          description: s.description ?? null,
          accountId: s.account_id ?? null,
          itemId,
          frequency: freq,
          avgDays,
          amount,
          plaidAmount,
          nextDate,
          plaidNextDate,
          estimated: !s.predicted_next_date,
          active,
          dismissed: existing?.dismissed === true,
          fundCategoryId:
            typeof existing?.fundCategoryId === 'string'
              ? existing.fundCategoryId
              : null,
          source: 'plaid',
          userEdited: [...userEdited],
          lastAmount: lastAmount ?? null,
          previousAmount: previousAmount ?? null,
          balancePayment,
          anchorDay,
          lastDate,
          transactionCount: s.transaction_ids?.length ?? null,
          createdAt: existing?.createdAt ?? new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        });

        // Tag recent transactions with this stream so rows can show the
        // recurring marker. Bounded to the newest few ids per stream. When
        // the bill is linked to a fund, also categorize the charge into it —
        // user edits and splits always win.
        const fundCatId =
          typeof existing?.fundCategoryId === 'string'
            ? existing.fundCategoryId
            : null;
        for (const tid of (s.transaction_ids ?? []).slice(-6)) {
          const ptr = await getItem(`TID#${tid}`, '-');
          if (!ptr?.month || !ptr?.date) continue;
          const pk = `TXN#${ptr.month}`;
          const sk = txnSK(ptr.date as string, tid);
          const txn = await getItem(pk, sk);
          if (!txn) continue;
          const updates: Record<string, unknown> = {};
          if (txn.recurringId !== id) updates.recurringId = id;
          const edited = new Set<string>(
            (txn.userEdited as string[] | undefined) ?? [],
          );
          const hasSplits =
            Array.isArray(txn.splits) && (txn.splits as unknown[]).length > 0;
          if (
            fundCatId &&
            !hasSplits &&
            !edited.has('categoryId') &&
            txn.categoryId !== fundCatId
          ) {
            updates.categoryId = fundCatId;
          }
          if (Object.keys(updates).length > 0) {
            await updateItem(pk, sk, { ...updates, updatedAt: new Date().toISOString() });
          }
        }
      })(),
    );
  }

  // Streams that vanished from the response are no longer active.
  const existing = (await queryAll(PLAID_PK)) as Record<string, unknown>[];
  for (const rec of existing) {
    if (rec.source !== 'plaid' || rec.itemId !== itemId) continue;
    const streamId = String(rec.id).replace(/^plaid:/, '');
    if (!seen.has(streamId) && rec.active !== false) {
      upserts.push(
        updateItem(PLAID_PK, rec.id as string, { active: false }).then(
          () => undefined,
        ),
      );
    }
  }

  await Promise.all(upserts);
  return { ok: true as const, streams: seen.size, priceChanges };
}

// ---------- reads ----------

export interface RecurringBill {
  id: string;
  kind: RecKind;
  name: string;
  merchantName: string | null;
  amount: number; // cents
  frequency: RecFrequency;
  avgDays: number | null;
  anchorDay: number | null;
  nextDate: string;
  estimated: boolean;
  source: 'plaid' | 'manual';
  monthlyAmount: number;
  yearlyAmount: number;
  priceChange: { from: number; to: number; diff: number } | null;
  /** Set on card-payment streams: the card being paid and its balance. */
  balancePayment?: boolean;
  cardName?: string | null;
  cardBalance?: number | null; // cents
  /** Irregular-expense fund this bill draws from, if linked. */
  fundCategoryId?: string | null;
  fundName?: string | null;
}

export interface PaydayInfo {
  date: string;
  amount: number | null;
  name: string | null;
  overridden: boolean;
}

interface RecRecord {
  id: string;
  kind?: RecKind;
  name?: string;
  merchantName?: string | null;
  amount?: number;
  frequency?: RecFrequency;
  avgDays?: number | null;
  nextDate?: string;
  estimated?: boolean;
  source?: string;
  active?: boolean;
  dismissed?: boolean;
  itemId?: string | null;
  lastAmount?: number | null;
  previousAmount?: number | null;
  anchorDay?: number | null;
  balancePayment?: boolean;
  fundCategoryId?: string | null;
}

interface CreditAccount {
  id: string;
  name: string;
  /** Expected next payment in cents: unpaid statement balance, else current. */
  expectedCents: number;
  /** Last statement balance in cents — what autopay actually paid last time. */
  stmtCents: number | null;
  balanceCents: number | null;
}

/**
 * Match a card-payment stream to the credit account it pays. Streams don't
 * name the card, so we match the last payment amount against each card's
 * statement balance (or expected payment when no statement data exists).
 */
function matchCardPayment(
  paymentCents: number,
  cards: CreditAccount[],
): CreditAccount | null {
  let best: CreditAccount | null = null;
  let bestDiff = Infinity;
  for (const c of cards) {
    const targets = [c.expectedCents, c.stmtCents ?? c.expectedCents];
    const diff = Math.min(...targets.map((t) => Math.abs(t - paymentCents)));
    if (diff < bestDiff) {
      bestDiff = diff;
      best = c;
    }
  }
  if (!best) return null;
  const tolerance = Math.max(3000, best.expectedCents * 0.15);
  return bestDiff <= tolerance ? best : null;
}

function toRecurringBill(r: RecRecord, amount: number): RecurringBill {
  const freq = r.frequency ?? 'unknown';
  const avgDays = r.avgDays ?? null;
  return {
    id: r.id,
    kind: 'outflow',
    name: r.name ?? 'Recurring charge',
    merchantName: r.merchantName ?? null,
    amount,
    frequency: freq,
    avgDays,
    anchorDay: r.anchorDay ?? null,
    nextDate: r.nextDate as string,
    estimated: r.estimated === true || amount === 0,
    source: r.source === 'manual' ? ('manual' as const) : ('plaid' as const),
    monthlyAmount: monthlyEquivalent(amount, freq, avgDays),
    yearlyAmount: yearlyTotal(amount, freq, avgDays),
    priceChange: priceIncrease(r.previousAmount, r.lastAmount),
    balancePayment: r.balancePayment === true,
    fundCategoryId:
      typeof r.fundCategoryId === 'string' ? r.fundCategoryId : null,
  };
}

async function paydayDaySetting(): Promise<number | null> {
  const rec = await getItem(SETTINGS_PK, SETTINGS_SK);
  const v = rec?.paydayDay;
  return typeof v === 'number' && v >= 1 && v <= 31 ? v : null;
}

/** Next date falling on `day` of month (clamped), on/after floor. */
function nextDateForDay(day: number, floor: string): string {
  const [y, m] = floor.split('-').map(Number);
  for (let i = 0; i < 14; i++) {
    const total = y * 12 + (m - 1) + i;
    const yy = Math.floor((total - 1) / 12);
    const mm = ((total - 1) % 12) + 1;
    const dim = new Date(Date.UTC(yy, mm, 0)).getUTCDate();
    const d = `${yy}-${String(mm).padStart(2, '0')}-${String(Math.min(day, dim)).padStart(2, '0')}`;
    if (d >= floor) return d;
  }
  return floor;
}

export async function listRecurring() {
  const today = todayNY();
  const [records, items, paydayDay, acctRows, cats] = await Promise.all([
    queryAll(PLAID_PK),
    listItems(),
    paydayDaySetting(),
    queryAll('ACCT'),
    listCategories(),
  ]);
  const fundNames = new Map(
    (cats as { id: string; name: string }[]).map((c) => [c.id, c.name] as const),
  );
  const unlinked = new Set(
    items.filter((i) => i.status === 'unlinked').map((i) => i.SK as string),
  );

  const recs = (records as unknown as RecRecord[]).filter(
    (r) =>
      r.dismissed !== true &&
      r.active !== false &&
      typeof r.nextDate === 'string' &&
      // Hide plaid streams whose bank connection was removed.
      !(r.source === 'plaid' && r.itemId && unlinked.has(r.itemId)),
  );

  // Credit accounts for resolving what a card payment will actually be.
  // Plaid balances are dollars; convert to cents. Expected payment prefers
  // the statement balance — but only while that statement is unpaid. If the
  // last payment already covered it (allowing small residuals), the next
  // autopay pays new spending, so the current balance is the better estimate.
  const cards: CreditAccount[] = (acctRows as Record<string, unknown>[])
    .filter(
      (a) =>
        a.type === 'credit' &&
        a.hidden !== true &&
        typeof a.SK === 'string',
    )
    .map((a) => {
      const stmt = a.statementBalance as number | null | undefined;
      const current = a.current as number | null | undefined;
      const lastPay = a.lastPaymentAmount as number | null | undefined;
      const stmtPaid =
        stmt != null && lastPay != null && lastPay >= stmt * 0.9;
      const expected = stmtPaid ? current : (stmt ?? current ?? null);
      return {
        id: a.SK as string,
        name: String(
          a.nickname ?? a.officialName ?? a.name ?? 'Credit card',
        ),
        expectedCents: expected != null ? Math.round(expected * 100) : 0,
        stmtCents: stmt != null ? Math.round(stmt * 100) : null,
        balanceCents: current != null ? Math.round(current * 100) : null,
      };
    })
    .filter((c) => c.expectedCents > 0);

  const bills: RecurringBill[] = [];
  const cardPayments: RecurringBill[] = [];
  for (const r of recs) {
    if (r.kind !== 'outflow') continue;
    if (r.balancePayment === true) {
      // Amount that will actually be paid: matched card's expected payment,
      // else the stream's own last amount.
      const matchKey = r.lastAmount ?? r.amount ?? 0;
      const card = matchCardPayment(matchKey, cards);
      const amount = card?.expectedCents ?? r.amount ?? 0;
      cardPayments.push({
        ...toRecurringBill(r, amount),
        cardName: card?.name ?? null,
        cardBalance: card?.balanceCents ?? null,
      });
    } else {
      bills.push({
        ...toRecurringBill(r, r.amount ?? 0),
        fundName: r.fundCategoryId
          ? (fundNames.get(r.fundCategoryId as string) ?? null)
          : null,
      });
    }
  }
  bills.sort((a, b) => a.nextDate.localeCompare(b.nextDate));
  cardPayments.sort((a, b) => a.nextDate.localeCompare(b.nextDate));

  // Payday: soonest upcoming inflow stream, unless the user pinned a day.
  let payday: PaydayInfo | null = null;
  if (paydayDay != null) {
    const inflows = recs.filter((r) => r.kind === 'inflow');
    const typical =
      inflows
        .filter((r) => (r.amount ?? 0) >= 1000)
        .sort((a, b) => (b.amount ?? 0) - (a.amount ?? 0))[0]?.amount ?? null;
    payday = {
      date: nextDateForDay(paydayDay, today),
      amount: typical,
      name: 'Payday',
      overridden: true,
    };
  } else {
    // Payday = the largest recurring deposit (paychecks dwarf interest and
    // small transfers). Require at least $10 to keep noise out.
    const inflows = recs
      .filter((r) => r.kind === 'inflow' && (r.amount ?? 0) >= 1000)
      .map((r) => ({
        r,
        date: rollForward(
          r.nextDate as string,
          r.frequency ?? 'unknown',
          r.avgDays ?? null,
          today,
          r.anchorDay ?? null,
        ),
      }))
      .sort(
        (a, b) =>
          (b.r.amount ?? 0) - (a.r.amount ?? 0) ||
          a.date.localeCompare(b.date),
      );
    const first = inflows[0];
    if (first) {
      payday = {
        date: first.date,
        amount: first.r.amount ?? null,
        name: first.r.name ?? null,
        overridden: false,
      };
    }
  }

  // Charges landing in the next 7 days (for the "Coming up" summary) —
  // bills and card payments both count.
  const horizon = addDays(today, 7);
  let next7Count = 0;
  let next7Total = 0;
  for (const b of [...bills, ...cardPayments]) {
    let d = b.nextDate;
    let guard = 0;
    while (d <= horizon && guard++ < 60) {
      if (d >= today) {
        next7Count++;
        next7Total += b.amount;
      }
      d = stepDate(d, b.frequency, b.avgDays, b.anchorDay);
    }
  }

  return {
    today,
    payday,
    paydayDay,
    bills,
    cardPayments,
    next7: { count: next7Count, total: next7Total },
  };
}

// ---------- transaction-derived manual bills ----------

function cleanMatchText(value: unknown) {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ');
}

function matchKeys(rec: Record<string, unknown>) {
  return [rec.customName, rec.merchantName, rec.name, rec.description]
    .map(cleanMatchText)
    .filter(Boolean);
}

function keysOverlap(a: string[], b: string[]) {
  return a.some((x) =>
    b.some(
      (y) =>
        x === y ||
        (x.length >= 4 && y.length >= 4 && (x.includes(y) || y.includes(x))),
    ),
  );
}

function similarAmounts(a: number, b: number) {
  return Math.abs(a - b) <= Math.max(100, Math.round(Math.max(a, b) * 0.1));
}

function isTxnMatch(
  selected: Record<string, unknown>,
  candidate: Record<string, unknown>,
) {
  if (candidate.id === selected.id) return true;
  if (candidate.pending === true || candidate.ignore === 'everything') {
    return false;
  }
  if (typeof candidate.amount !== 'number' || candidate.amount <= 0) {
    return false;
  }
  if (
    typeof selected.amount !== 'number' ||
    !similarAmounts(selected.amount, candidate.amount)
  ) {
    return false;
  }
  const selectedKeys = matchKeys(selected);
  return selectedKeys.length > 0 && keysOverlap(selectedKeys, matchKeys(candidate));
}

function daysBetween(a: string, b: string) {
  return Math.round((parseDate(b).getTime() - parseDate(a).getTime()) / 86400000);
}

function looksSemimonthly(dates: string[]) {
  const counts = new Map<string, number>();
  for (const d of dates) {
    const month = d.slice(0, 7);
    counts.set(month, (counts.get(month) ?? 0) + 1);
  }
  const vals = [...counts.values()];
  const twos = vals.filter((v) => v === 2).length;
  return (
    twos >= 2 &&
    vals.every((v) => v <= 2) &&
    twos / vals.length >= 0.6
  );
}

/** Infer a supported bill frequency from matching charge dates. */
export function inferRecurringFrequency(dates: string[]) {
  const ds = [
    ...new Set(
      dates.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)),
    ),
  ].sort();
  if (ds.length < 2) return null;
  const intervals = ds
    .slice(1)
    .map((d, i) => daysBetween(ds[i], d))
    .filter((d) => d > 0);
  if (intervals.length === 0) return null;

  if (looksSemimonthly(ds)) {
    const ok = intervals.filter((d) => d >= 11 && d <= 19).length;
    const hasLongGap = intervals.some((d) => d >= 16 && d <= 19);
    if (ok === intervals.length && hasLongGap) {
      return {
        frequency: 'semimonthly' as const,
        avgDays: avgDaysFor('semimonthly', null),
      };
    }
  }

  const targets: { frequency: RecFrequency; avg: number; tol: number }[] = [
    { frequency: 'weekly', avg: 7, tol: 2 },
    { frequency: 'biweekly', avg: 14, tol: 3 },
    { frequency: 'monthly', avg: 30.44, tol: 5 },
    { frequency: 'bimonthly', avg: 60.88, tol: 7 },
    { frequency: 'quarterly', avg: 91.31, tol: 10 },
    { frequency: 'biannual', avg: 182.62, tol: 18 },
    { frequency: 'yearly', avg: 365.25, tol: 22 },
  ];
  const needed = Math.ceil(intervals.length * 0.8);
  let best: { frequency: RecFrequency; avg: number; support: number } | null =
    null;
  for (const t of targets) {
    const support = intervals.filter(
      (d) => Math.abs(d - t.avg) <= t.tol,
    ).length;
    if (
      support >= needed &&
      (!best ||
        support > best.support ||
        (support === best.support && t.avg < best.avg))
    ) {
      best = { frequency: t.frequency, avg: t.avg, support };
    }
  }
  if (!best) return null;
  return {
    frequency: best.frequency,
    avgDays: avgDaysFor(best.frequency, null),
  };
}

function stripTxnKeys(rec: Record<string, unknown>) {
  const { PK: _pk, SK: _sk, ...rest } = rec;
  return rest;
}

/** Previous money-out charges that look like the selected transaction. */
export async function recurringTransactionMatches(transactionId: string) {
  const selected = await txnRecordById(transactionId);
  if (!selected) throw new RecError('Transaction not found');
  const selectedDate = typeof selected.date === 'string' ? selected.date : '';
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(selectedDate) ||
    typeof selected.amount !== 'number' ||
    selected.amount <= 0
  ) {
    throw new RecError('Select a money-out transaction');
  }

  const rows = await allTxnRows();
  const matches = rows
    .filter(
      (r) =>
        isTxnMatch(selected, r) &&
        typeof r.date === 'string' &&
        /^\d{4}-\d{2}-\d{2}$/.test(r.date),
    )
    .sort((a, b) => String(b.date).localeCompare(String(a.date)));

  const inferred = inferRecurringFrequency(
    matches.map((r) => String(r.date)).sort(),
  );
  let suggestion = null;
  if (inferred) {
    const latestDate = matches.length
      ? String(matches[0].date)
      : selectedDate;
    const anchorDay = matches.reduce(
      (max, r) => Math.max(max, Number(String(r.date).slice(8, 10))),
      Number(selectedDate.slice(8, 10)),
    );
    suggestion = {
      frequency: inferred.frequency,
      avgDays: inferred.avgDays,
      nextDate: rollForward(
        latestDate,
        inferred.frequency,
        inferred.avgDays,
        todayNY(),
        anchorDay,
      ),
      matchCount: matches.length,
    };
  }

  return {
    transaction: stripTxnKeys(selected),
    matches: matches.slice(0, 12).map(stripTxnKeys),
    matchCount: matches.length,
    suggestion,
  };
}

// ---------- manual bills ----------

export async function createRecurring(body: Record<string, unknown>) {
  const transactionId =
    typeof body.transactionId === 'string' && body.transactionId.trim()
      ? body.transactionId.trim()
      : null;
  const sourceTxn = transactionId ? await txnRecordById(transactionId) : null;
  if (transactionId && !sourceTxn) {
    throw new RecError('Transaction not found');
  }
  if (
    sourceTxn &&
    (typeof sourceTxn.amount !== 'number' || sourceTxn.amount <= 0)
  ) {
    throw new RecError('Select a money-out transaction');
  }

  const fallbackName = sourceTxn
    ? String(
        sourceTxn.customName ?? sourceTxn.merchantName ?? sourceTxn.name ?? '',
      ).trim()
    : '';
  const name = String(body.name ?? fallbackName).trim();
  if (!name) throw new RecError('name is required');
  const freq = String(body.frequency ?? 'monthly') as RecFrequency;
  if (!REC_FREQUENCIES.includes(freq)) {
    throw new RecError(
      `frequency must be one of ${REC_FREQUENCIES.join(', ')}`,
    );
  }
  let amountCents: number;
  if (typeof body.amountCents === 'number') {
    amountCents = Math.round(body.amountCents);
  } else if (typeof body.amount === 'number') {
    amountCents = Math.round(body.amount * 100);
  } else if (sourceTxn && typeof sourceTxn.amount === 'number') {
    amountCents = sourceTxn.amount;
  } else {
    amountCents = NaN;
  }
  if (!Number.isFinite(amountCents) || amountCents <= 0) {
    throw new RecError('amount must be a positive number');
  }
  const date =
    typeof body.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.date)
      ? body.date
      : todayNY();
  const id = `m-${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`;
  const rec = {
    PK: PLAID_PK,
    SK: id,
    id,
    kind: 'outflow',
    name,
    merchantName: name,
    amount: amountCents,
    frequency: freq,
    avgDays: avgDaysFor(freq, null),
    anchorDay: Number(date.slice(8, 10)),
    nextDate: date,
    estimated: false,
    active: true,
    dismissed: false,
    fundCategoryId: null,
    source: 'manual',
    userEdited: [],
    ...(transactionId
      ? {
          sourceTransactionId: transactionId,
          sourceTransactionDate:
            typeof sourceTxn?.date === 'string' ? sourceTxn.date : null,
        }
      : {}),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  await putItem(rec);
  const { PK: _p, SK: _s, ...rest } = rec;
  return rest;
}

const EDITABLE_REC = ['name', 'amount', 'frequency', 'nextDate'] as const;

// ---------- fund links ----------

/**
 * Transactions that belong to a bill: stamped recurringId matches plus
 * name/amount similarity (covers history the stamp loop never reached and
 * manual bills, which get no stamps). User-edited categories and splits
 * always win.
 */
async function categorizeBillTransactions(
  bill: Record<string, unknown>,
  categoryId: string,
  rows?: Record<string, unknown>[],
) {
  const txnRows = rows ?? (await allTxnRows());
  const selected = {
    id:
      typeof bill.sourceTransactionId === 'string'
        ? bill.sourceTransactionId
        : `bill:${String(bill.id)}`,
    amount: typeof bill.amount === 'number' ? bill.amount : 0,
    customName: null,
    merchantName:
      (bill.merchantName as string | null) ?? (bill.name as string) ?? null,
    name: (bill.name as string) ?? null,
    description: null,
  };
  const billId = String(bill.id);
  let categorized = 0;
  for (const row of txnRows) {
    if (typeof row.PK !== 'string' || !row.PK.startsWith('TXN#')) continue;
    const edited = new Set<string>(
      (row.userEdited as string[] | undefined) ?? [],
    );
    if (edited.has('categoryId')) continue;
    if (Array.isArray(row.splits) && (row.splits as unknown[]).length > 0) {
      continue;
    }
    if (row.categoryId === categoryId) continue;
    const hit =
      row.recurringId === billId || isTxnMatch(selected, row);
    if (!hit) continue;
    await updateItem(row.PK, row.SK as string, {
      categoryId,
      updatedAt: new Date().toISOString(),
    });
    categorized++;
  }
  return categorized;
}

/**
 * Manual bills get no Plaid recurring stamps, so the daily sync re-matches
 * their charges by name/amount. Plaid bills are handled in the stamp loop.
 */
export async function syncManualFundBillTransactions() {
  const records = (await queryAll(PLAID_PK)) as Record<string, unknown>[];
  const bills = records.filter(
    (r) =>
      r.source === 'manual' &&
      typeof r.fundCategoryId === 'string' &&
      r.fundCategoryId &&
      r.active !== false &&
      r.dismissed !== true,
  );
  if (bills.length === 0) return { categorized: 0 };
  const rows = await allTxnRows();
  let categorized = 0;
  for (const b of bills) {
    categorized += await categorizeBillTransactions(
      b,
      b.fundCategoryId as string,
      rows,
    );
  }
  return { categorized };
}

export async function updateRecurring(id: string, body: Record<string, unknown>) {
  const rec = (await getItem(PLAID_PK, id)) as Record<string, unknown> | undefined;
  if (!rec) throw new RecError('Bill not found');

  const userEdited = new Set<string>(
    (rec.userEdited as string[] | undefined) ?? [],
  );

  if (body.dismissed !== undefined) {
    rec.dismissed = body.dismissed === true;
    rec.updatedAt = new Date().toISOString();
    await putItem(rec);
    return { ok: true, dismissed: rec.dismissed };
  }

  if (body.name !== undefined) {
    const v = String(body.name ?? '').trim();
    if (!v) throw new RecError('name cannot be empty');
    rec.name = v;
    userEdited.add('name');
  }
  if (body.amount !== undefined || body.amountCents !== undefined) {
    const cents =
      typeof body.amountCents === 'number'
        ? Math.round(body.amountCents)
        : typeof body.amount === 'number'
          ? Math.round(body.amount * 100)
          : NaN;
    if (!Number.isFinite(cents) || cents <= 0) {
      throw new RecError('amount must be a positive number');
    }
    rec.amount = cents;
    userEdited.add('amount');
  }
  if (body.frequency !== undefined) {
    const f = String(body.frequency) as RecFrequency;
    if (!REC_FREQUENCIES.includes(f)) {
      throw new RecError('invalid frequency');
    }
    rec.frequency = f;
    rec.avgDays = avgDaysFor(f, (rec.avgDays as number | null) ?? null);
    userEdited.add('frequency');
  }
  if (body.nextDate !== undefined) {
    const d = String(body.nextDate ?? '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) {
      throw new RecError('nextDate must be YYYY-MM-DD');
    }
    rec.nextDate = d;
    rec.anchorDay = Number(d.slice(8, 10));
    userEdited.add('nextDate');
  }

  let categorized: number | undefined;
  if (body.fundCategoryId !== undefined) {
    if (body.fundCategoryId === null || body.fundCategoryId === '') {
      rec.fundCategoryId = null;
    } else {
      const catId = String(body.fundCategoryId);
      const cats = await listCategories();
      const cat = (cats as { id: string; fund?: boolean; fundMode?: string }[]).find(
        (c) => c.id === catId,
      );
      if (!cat || cat.fund !== true) {
        throw new RecError('Choose an irregular expense fund');
      }
      if (cat.fundMode === 'auto') {
        const others = (await queryAll(PLAID_PK)) as Record<
          string,
          unknown
        >[];
        const clash = others.some(
          (r) =>
            r.id !== id &&
            r.fundCategoryId === catId &&
            r.dismissed !== true,
        );
        if (clash) {
          throw new RecError(
            'That fund already has a linked bill — auto funds support one bill',
          );
        }
      }
      rec.fundCategoryId = catId;
      categorized = await categorizeBillTransactions(rec, catId);
    }
  }

  rec.userEdited = [...userEdited];
  rec.updatedAt = new Date().toISOString();
  await putItem(rec);
  return { ok: true, ...(categorized !== undefined ? { categorized } : {}) };
}

// ---------- settings (payday override) ----------

export async function getSettings() {
  const rec = (await getItem(SETTINGS_PK, SETTINGS_SK)) ?? {};
  const legacy = Array.isArray(rec.budgetWarningThresholds)
    ? (rec.budgetWarningThresholds as number[]).filter(
        (t) => t > 0 && t <= 1000,
      )
    : [];
  const stored = rec.budgetWarningThreshold;
  return {
    // Single "warn at" percent; null disables early warnings. The over-
    // budget alert (101%) is unconditional and not stored here.
    budgetWarningThreshold:
      stored === null
        ? null
        : typeof stored === 'number' && stored > 0 && stored <= 1000
          ? stored
          : (legacy[0] ?? 90),
    priceChangeAlerts: rec.priceChangeAlerts !== false,
    weeklySummaryEnabled: rec.weeklySummaryEnabled !== false,
    weeklySummaryDay:
      typeof rec.weeklySummaryDay === 'number' ? rec.weeklySummaryDay : 0,
    weeklySummaryHour:
      typeof rec.weeklySummaryHour === 'number' ? rec.weeklySummaryHour : 18,
    paydayDay: typeof rec.paydayDay === 'number' ? rec.paydayDay : null,
  };
}

export async function putSettings(body: Record<string, unknown>) {
  const updates: Record<string, unknown> = {};
  if (body.paydayDay !== undefined) {
    const v = body.paydayDay;
    if (v === null) {
      updates.paydayDay = null;
    } else {
      const n = Math.round(Number(v));
      if (!Number.isFinite(n) || n < 1 || n > 31) {
        throw new RecError('paydayDay must be 1-31 or null');
      }
      updates.paydayDay = n;
    }
  }
  const warnPct = (v: unknown) => {
    if (v === null) return null;
    const n = Math.round(Number(v));
    if (!Number.isFinite(n) || n < 1 || n > 1000) {
      throw new RecError('budgetWarningThreshold must be 1-1000 or null');
    }
    return n;
  };
  if (body.budgetWarningThreshold !== undefined) {
    updates.budgetWarningThreshold = warnPct(body.budgetWarningThreshold);
  } else if (body.budgetWarningThresholds !== undefined) {
    // Legacy array form: the first threshold becomes the warn-at percent.
    const v = body.budgetWarningThresholds;
    if (!Array.isArray(v)) {
      throw new RecError('budgetWarningThresholds must be an array');
    }
    const ts = [
      ...new Set(
        v.map((t) => Math.round(Number(t))).filter((t) => t > 0 && t <= 1000),
      ),
    ].sort((a, b) => a - b);
    updates.budgetWarningThreshold = ts[0] ?? null;
  }
  for (const flag of ['priceChangeAlerts', 'weeklySummaryEnabled'] as const) {
    if (body[flag] !== undefined) {
      if (typeof body[flag] !== 'boolean') {
        throw new RecError(`${flag} must be a boolean`);
      }
      updates[flag] = body[flag];
    }
  }
  if (body.weeklySummaryDay !== undefined) {
    const n = Math.round(Number(body.weeklySummaryDay));
    if (!Number.isFinite(n) || n < 0 || n > 6) {
      throw new RecError('weeklySummaryDay must be 0-6');
    }
    updates.weeklySummaryDay = n;
  }
  if (body.weeklySummaryHour !== undefined) {
    const n = Math.round(Number(body.weeklySummaryHour));
    if (!Number.isFinite(n) || n < 0 || n > 23) {
      throw new RecError('weeklySummaryHour must be 0-23');
    }
    updates.weeklySummaryHour = n;
  }
  if (Object.keys(updates).length > 0) {
    await updateItem(SETTINGS_PK, SETTINGS_SK, {
      ...updates,
      updatedAt: new Date().toISOString(),
    });
  }
  return getSettings();
}

