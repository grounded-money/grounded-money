import { randomBytes } from 'node:crypto';
import { getSecret } from './aws.js';
import { getItem, putItem, queryAll, updateItem } from './db.js';
import { BILLS_KEY, getBudgets } from './budgets.js';
import { listCategories } from './categories.js';
import { getSettings, listRecurring } from './recurring.js';
import { now, todayNY } from './transactions.js';

/**
 * Alerts: every alert is stored as a NOTE record (the in-app
 * Notifications screen) and posted to the private Slack channel. SENT
 * records dedupe so each alert fires once. All Slack/SSM failures are
 * swallowed — alerts must never break a sync.
 */

const NOTE_PK = 'NOTE';
const SENT_PK = 'SENT';
const NOTE_TTL_SECONDS = 90 * 24 * 3600;
const SENT_TTL_SECONDS = 45 * 24 * 3600;

export function fmtMoney(cents: number) {
  const abs = Math.abs(Math.round(cents));
  const s = `$${(abs / 100).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
  return cents < 0 ? `-${s}` : s;
}

function epochPlus(seconds: number) {
  return Math.floor(Date.now() / 1000) + seconds;
}

async function slackPost(text: string) {
  try {
    const url = await getSecret('/slack/webhook-url').catch(() => null);
    if (!url) return false;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text }),
    });
    return res.ok;
  } catch (e) {
    console.error(
      `[alerts] slack post failed: ${e instanceof Error ? e.message : e}`,
    );
    return false;
  }
}

async function wasSent(key: string) {
  return (await getItem(SENT_PK, key)) !== undefined;
}

async function markSent(key: string) {
  await putItem({
    PK: SENT_PK,
    SK: key,
    sentAt: now(),
    ttl: epochPlus(SENT_TTL_SECONDS),
  });
}

/** Store an in-app notification, then mirror it to Slack. */
export async function notify(
  type: string,
  text: string,
  data?: Record<string, unknown>,
) {
  const id = `${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`;
  const createdAt = now();
  await putItem({
    PK: NOTE_PK,
    SK: `${createdAt}#${id}`,
    id,
    type,
    text,
    data: data ?? null,
    read: false,
    createdAt,
    ttl: epochPlus(NOTE_TTL_SECONDS),
  });
  await slackPost(text);
  return { id };
}

// ---------- budget warnings ----------

/** Every budget row alerts once it passes 100% of its limit. */
const OVER_BUDGET_PCT = 101;

/**
 * Budget row keys the user has muted per-category (checkbox in Alerts).
 * Only suppresses the "warn at" alert — the over-budget alert always
 * fires. The bills row is a single aggregate, so it counts as muted only
 * when every bills-group category is muted.
 */
async function mutedBudgetKeys() {
  const cats = await listCategories();
  const muted = new Set(
    cats.filter((c) => c.alertsMuted === true).map((c) => c.id),
  );
  const bills = cats.filter((c) => c.group === 'bills');
  if (bills.length > 0 && bills.every((c) => muted.has(c.id))) {
    muted.add(BILLS_KEY);
  }
  return muted;
}

function monthLabel(month: string) {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleString('en-US', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

/**
 * After a sync: warn once per budget row per month. Every row alerts when
 * it passes OVER_BUDGET_PCT; rows whose category isn't muted also alert at
 * the configured "warn at" percent. Skipped entirely while a CSV import is
 * committing, since import transactions would trip thresholds early.
 */
export async function runBudgetAlerts(month?: string) {
  try {
    const m = month ?? todayNY().slice(0, 7);
    if (m !== todayNY().slice(0, 7)) return { sent: 0 };
    const settings = await getSettings();
    const warnPct = settings.budgetWarningThreshold;

    const imports = await queryAll('IMPORT');
    if (imports.some((r) => r.status === 'committing')) {
      return { sent: 0, skipped: 'import' };
    }

    const [budgets, muted] = await Promise.all([
      getBudgets(m),
      warnPct == null ? Promise.resolve(new Set<string>()) : mutedBudgetKeys(),
    ]);
    let sent = 0;
    for (const row of budgets.categories) {
      if (row.limit == null || row.limit <= 0) continue;
      const pct = (row.budgetSpent / row.limit) * 100;
      const pctRounded = Math.round(pct);

      if (pct >= OVER_BUDGET_PCT) {
        const key = `budget:${m}:${row.key}:${OVER_BUDGET_PCT}`;
        if (!(await wasSent(key))) {
          await markSent(key);
          await notify(
            'budget',
            `${row.name} is over its ${monthLabel(m)} budget — ${fmtMoney(row.budgetSpent)} of ${fmtMoney(row.limit)} spent.`,
            { month: m, key: row.key, threshold: OVER_BUDGET_PCT, pct: pctRounded },
          );
          sent++;
        }
      }

      if (warnPct == null || muted.has(row.key) || pct < warnPct) continue;
      const key = `budget:${m}:${row.key}:${warnPct}`;
      if (await wasSent(key)) continue;
      await markSent(key);
      await notify(
        'budget',
        `${row.name} is at ${pctRounded}% of its ${monthLabel(m)} budget — ${fmtMoney(row.budgetSpent)} of ${fmtMoney(row.limit)} spent.`,
        { month: m, key: row.key, threshold: warnPct, pct: pctRounded },
      );
      sent++;
    }
    return { sent };
  } catch (e) {
    console.error(
      `[alerts] budget alerts failed: ${e instanceof Error ? e.message : e}`,
    );
    return { sent: 0, error: true };
  }
}

// ---------- price changes ----------

export interface PriceChange {
  id: string;
  name: string;
  from: number; // cents
  to: number; // cents
}

/** One alert per recurring bill per new amount. */
export async function runPriceAlerts(changes: PriceChange[]) {
  try {
    if (changes.length === 0) return { sent: 0 };
    const settings = await getSettings();
    if (settings.priceChangeAlerts === false) return { sent: 0 };
    let sent = 0;
    for (const c of changes) {
      const key = `price:${c.id}:${c.to}`;
      if (await wasSent(key)) continue;
      await markSent(key);
      await notify(
        'price',
        `${c.name} went up from ${fmtMoney(c.from)} to ${fmtMoney(c.to)}.`,
        { recurringId: c.id, from: c.from, to: c.to },
      );
      sent++;
    }
    return { sent };
  } catch (e) {
    console.error(
      `[alerts] price alerts failed: ${e instanceof Error ? e.message : e}`,
    );
    return { sent: 0, error: true };
  }
}

// ---------- weekly summary ----------

export interface DigestInput {
  monthLabel: string;
  spent: number; // cents, all in-scope spend MTD
  left: number | null; // cents, budget left (null = no limits set)
  over: { name: string; overBy: number }[];
  next7: { count: number; total: number; items: string[] };
}

export function buildDigestMessage(d: DigestInput) {
  const lines = [
    `*Weekly summary — ${d.monthLabel}*`,
    `Spent ${fmtMoney(d.spent)} so far` +
      (d.left === null
        ? '.'
        : `, ${fmtMoney(Math.max(0, d.left))} left in the budget.`),
  ];
  if (d.over.length > 0) {
    lines.push(
      'Over budget: ' +
        d.over.map((o) => `${o.name} by ${fmtMoney(o.overBy)}`).join(', ') +
        '.',
    );
  }
  if (d.next7.count > 0) {
    lines.push(
      `${d.next7.count} bill${d.next7.count === 1 ? '' : 's'} in the next 7 days (${fmtMoney(d.next7.total)})` +
        (d.next7.items.length ? `: ${d.next7.items.join(', ')}.` : '.'),
    );
  } else {
    lines.push('No bills due in the next 7 days.');
  }
  return lines.join('\n');
}

function nyNow() {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    weekday: 'short',
    hour: 'numeric',
    hour12: false,
  }).formatToParts(new Date());
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  const dow: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
  };
  return { weekday: dow[get('weekday')] ?? 0, hour: Number(get('hour')) % 24 };
}

function addDays(date: string, n: number) {
  const [y, m, d] = date.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

/**
 * Build and send the weekly summary. Unless `force` is set, it only runs
 * on the configured NY weekday/hour and at most once per day.
 */
export async function runDigest(opts: { force?: boolean } = {}) {
  try {
    const settings = await getSettings();
    const today = todayNY();
    if (!opts.force) {
      if (settings.weeklySummaryEnabled === false) {
        return { sent: 0, skipped: 'disabled' };
      }
      const { weekday, hour } = nyNow();
      if (
        weekday !== settings.weeklySummaryDay ||
        hour !== settings.weeklySummaryHour
      ) {
        return { sent: 0, skipped: 'schedule' };
      }
      const key = `digest:${today}`;
      if (await wasSent(key)) return { sent: 0, skipped: 'sent' };
      await markSent(key);
    }

    const month = today.slice(0, 7);
    const [budgets, rec] = await Promise.all([getBudgets(month), listRecurring()]);
    const horizon = addDays(today, 7);
    const upcoming = [...rec.bills, ...rec.cardPayments]
      .filter((b) => b.nextDate >= today && b.nextDate <= horizon)
      .slice(0, 5)
      .map((b) => b.name);
    const over = budgets.categories
      .filter((r) => r.limit != null && r.limit > 0 && r.budgetSpent > r.limit)
      .map((r) => ({
        name: r.name,
        overBy: r.budgetSpent - (r.limit ?? 0),
      }));

    const text = buildDigestMessage({
      monthLabel: monthLabel(month),
      spent: budgets.totals.spent,
      left: budgets.totals.left,
      over,
      next7: {
        count: rec.next7.count,
        total: rec.next7.total,
        items: upcoming,
      },
    });
    await notify('weekly', text, {
      month,
      spent: budgets.totals.spent,
      left: budgets.totals.left,
    });
    return { sent: 1 };
  } catch (e) {
    console.error(
      `[alerts] digest failed: ${e instanceof Error ? e.message : e}`,
    );
    return { sent: 0, error: true };
  }
}

// ---------- monthly fund settlement ----------

/**
 * Once per month (days 1-3, deduped): report last month's fund draws vs this
 * month's contributions and the net cash movement needed between checking
 * and savings. Positive = move to savings, negative = move back.
 */
export async function runFundSettlement() {
  try {
    const today = todayNY();
    if (Number(today.slice(8, 10)) > 3) return { sent: 0, skipped: 'schedule' };
    const month = today.slice(0, 7);
    const key = `funds:${month}`;
    if (await wasSent(key)) return { sent: 0, skipped: 'sent' };

    const budgets = await getBudgets(month);
    const { setAside, prevFundSpend, netTransfer } = budgets.totals;
    if (budgets.funds.length === 0 && prevFundSpend === 0) {
      return { sent: 0, skipped: 'no-funds' };
    }
    await markSent(key);

    const [y, m] = month.split('-').map(Number);
    const prevMonthStr =
      m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
    const lines = [
      `*Fund settlement — ${monthLabel(month)}*`,
      `Funds spent ${fmtMoney(prevFundSpend)} in ${monthLabel(prevMonthStr)}; ${fmtMoney(setAside)} goes into funds in ${monthLabel(month)}.`,
    ];
    if (netTransfer > 0) {
      lines.push(`Move ${fmtMoney(netTransfer)} from checking to savings.`);
    } else if (netTransfer < 0) {
      lines.push(`Move ${fmtMoney(-netTransfer)} from savings to checking.`);
    } else {
      lines.push('Funds are square — no transfer needed.');
    }
    // Manual account balances don't sync — nudge a monthly review.
    const accts = await queryAll('ACCT');
    if (accts.some((a) => a.manual === true)) {
      lines.push(
        'Reminder: update balances on your manual accounts so linked goals and net worth stay accurate.',
      );
    }
    await notify('funds', lines.join('\n'), {
      month,
      setAside,
      prevFundSpend,
      netTransfer,
    });
    return { sent: 1 };
  } catch (e) {
    console.error(
      `[alerts] fund settlement failed: ${e instanceof Error ? e.message : e}`,
    );
    return { sent: 0, error: true };
  }
}

/** Hourly schedule hook: runs the digest only at the configured time. */
export async function maybeRunDigest(force = false) {
  const digest = await runDigest({ force });
  await runFundSettlement().catch((e) => {
    console.error(`[alerts] fund settlement failed: ${e}`);
  });
  return digest;
}

// ---------- in-app notification reads ----------

export async function listNotifications() {
  const rows = await queryAll(NOTE_PK);
  const notes = rows
    .map((r) => {
      const { PK: _p, SK: sk, ttl: _t, ...rest } = r;
      return { sk: sk as string, rec: rest };
    })
    .sort((a, b) => b.sk.localeCompare(a.sk))
    .slice(0, 100)
    .map((n) => n.rec);
  const unreadCount = notes.filter((n) => n.read !== true).length;
  return { notifications: notes, unreadCount };
}

export async function markNotificationRead(id: string, read: boolean) {
  const rows = await queryAll(NOTE_PK);
  const rec = rows.find((r) => r.id === id);
  if (!rec) return null;
  await updateItem(NOTE_PK, rec.SK as string, {
    read,
    readAt: read ? now() : null,
  });
  return { ok: true, read };
}

export async function markAllNotificationsRead() {
  const rows = await queryAll(NOTE_PK);
  const unread = rows.filter((r) => r.read !== true);
  await Promise.all(
    unread.map((r) =>
      updateItem(NOTE_PK, r.SK as string, { read: true, readAt: now() }),
    ),
  );
  return { ok: true, count: unread.length };
}
