import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Ban,
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  MoreVertical,
  Pencil,
  Plus,
  Wallet,
} from 'lucide-react';
import { getAccounts } from '../api/plaid';
import {
  createRecurring,
  getRecurring,
  updateRecurring,
  updateSettings,
  type RecFrequency,
  type RecurringBill,
  type RecurringResponse,
} from '../api/recurring';
import { Sheet } from '../components/Sheet';
import { ErrorState, Loading } from '../components/States';
import {
  formatMoney,
  shiftDate,
  todayNY,
  txnDayLabel,
} from '../utils/format';
import type { Account } from '../types';

const money = (cents: number | null | undefined) =>
  formatMoney(cents ?? 0, { cents: true });

const FREQ_LABELS: Record<RecFrequency, string> = {
  weekly: 'Weekly',
  biweekly: 'Every 2 weeks',
  semimonthly: 'Twice a month',
  monthly: 'Monthly',
  yearly: 'Yearly',
  unknown: 'Recurring',
};

const EDIT_FREQS: RecFrequency[] = [
  'weekly',
  'biweekly',
  'monthly',
  'yearly',
];

// ---------- date math (mirrors backend stepDate) ----------

function parseDay(s: string) {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

function fmtDay(dt: Date) {
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

function addDays(s: string, n: number) {
  const dt = parseDay(s);
  dt.setUTCDate(dt.getUTCDate() + n);
  return fmtDay(dt);
}

function stepBill(b: RecurringBill, date: string): string {
  const dt = parseDay(date);
  const dom = b.anchorDay ?? dt.getUTCDate();
  switch (b.frequency) {
    case 'weekly':
      return addDays(date, 7);
    case 'biweekly':
      return addDays(date, 14);
    case 'semimonthly':
      return addDays(date, 15);
    case 'yearly': {
      const y = dt.getUTCFullYear() + 1;
      const m = dt.getUTCMonth();
      const dim = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
      return `${y}-${String(m + 1).padStart(2, '0')}-${String(Math.min(dom, dim)).padStart(2, '0')}`;
    }
    case 'monthly': {
      const total = dt.getUTCFullYear() * 12 + dt.getUTCMonth() + 1;
      const ny = Math.floor(total / 12);
      const nm = (total % 12) + 1;
      const dim = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
      return `${ny}-${String(nm).padStart(2, '0')}-${String(Math.min(dom, dim)).padStart(2, '0')}`;
    }
    default: {
      const days = b.avgDays && b.avgDays > 0 ? Math.round(b.avgDays) : 30;
      return addDays(date, days);
    }
  }
}

/** All occurrence dates of a bill within [start, end] inclusive. */
function occurrencesBetween(
  b: RecurringBill,
  start: string,
  end: string,
): string[] {
  const out: string[] = [];
  let d = b.nextDate;
  let guard = 0;
  while (d < start && guard++ < 800) d = stepBill(b, d);
  while (d <= end && guard++ < 800) {
    out.push(d);
    d = stepBill(b, d);
  }
  return out;
}

/** date -> bill ids occurring that day, for a window. */
function dayChargeMap(
  bills: RecurringBill[],
  start: string,
  end: string,
): Map<string, RecurringBill[]> {
  const map = new Map<string, RecurringBill[]>();
  for (const b of bills) {
    for (const d of occurrencesBetween(b, start, end)) {
      const list = map.get(d) ?? [];
      list.push(b);
      map.set(d, list);
    }
  }
  return map;
}

function relativeLabel(date: string, today: string) {
  if (date === today) return 'Today';
  if (date === shiftDate(today, 1)) return 'Tomorrow';
  if (date === shiftDate(today, -1)) return 'Yesterday';
  return txnDayLabel(date);
}

function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('');
}

// ---------- screen ----------

export function Bills() {
  const [tab, setTab] = useState<'upcoming' | 'all'>('upcoming');
  const [data, setData] = useState<RecurringResponse | null>(null);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [paydayView, setPaydayView] = useState(false);
  const [calExpanded, setCalExpanded] = useState(false);
  const [calMonth, setCalMonth] = useState(() => todayNY().slice(0, 7));
  const [daySheet, setDaySheet] = useState<string | null>(null);
  const [menuBill, setMenuBill] = useState<RecurringBill | null>(null);
  const [form, setForm] = useState<
    | { mode: 'new' }
    | { mode: 'edit' | 'dateamount'; bill: RecurringBill }
    | null
  >(null);
  const [paydayEdit, setPaydayEdit] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [r, a] = await Promise.all([
        getRecurring(),
        getAccounts().catch(() => null),
      ]);
      setData(r);
      setAccounts(a?.accounts ?? []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Can't load bills");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const today = data?.today ?? todayNY();
  const bills = useMemo(() => data?.bills ?? [], [data]);
  const cardPays = useMemo(() => data?.cardPayments ?? [], [data]);
  const payday = data?.payday ?? null;
  // Bills + card payments, for calendar strips and coming-soon lists.
  const allCharges = useMemo(
    () => [...bills, ...cardPays],
    [bills, cardPays],
  );

  // Two-week strip: today through +13 days.
  const stripDays = useMemo(
    () => Array.from({ length: 14 }, (_, i) => shiftDate(today, i)),
    [today],
  );
  const stripEnd = stripDays[stripDays.length - 1];
  const stripCharges = useMemo(
    () => dayChargeMap(allCharges, today, stripEnd),
    [allCharges, today, stripEnd],
  );
  const paydayDates = useMemo(() => {
    const s = new Set<string>();
    if (payday) s.add(payday.date);
    return s;
  }, [payday]);

  // Full-month calendar for the expanded view.
  const monthCharges = useMemo(() => {
    const [y, m] = calMonth.split('-').map(Number);
    const start = `${calMonth}-01`;
    const dim = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const end = `${calMonth}-${String(dim).padStart(2, '0')}`;
    return dayChargeMap(allCharges, start, end);
  }, [allCharges, calMonth]);

  const monthGrid = useMemo(() => {
    const [y, m] = calMonth.split('-').map(Number);
    const dim = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const first = new Date(Date.UTC(y, m - 1, 1));
    const dow = first.getUTCDay(); // Sunday = 0
    const cells: (string | null)[] = [
      ...Array.from({ length: dow }, () => null),
      ...Array.from(
        { length: dim },
        (_, i) =>
          `${calMonth}-${String(i + 1).padStart(2, '0')}`,
      ),
    ];
    while (cells.length % 7 !== 0) cells.push(null);
    return cells;
  }, [calMonth]);

  const shiftCalMonth = (delta: number) => {
    const [y, m] = calMonth.split('-').map(Number);
    const total = y * 12 + (m - 1) + delta;
    const ny = Math.floor(total / 12);
    const nm = (total % 12) + 1;
    setCalMonth(`${ny}-${String(nm).padStart(2, '0')}`);
  };

  // Payday view figures.
  const paydayInfo = useMemo(() => {
    if (!payday) return null;
    // Plaid account balances are dollars; bills are cents.
    const checking =
      accounts
        .filter(
          (a) =>
            a.type === 'depository' &&
            (a.subtype === 'checking' ||
              !accounts.some(
                (x) => x.type === 'depository' && x.subtype === 'checking',
              )),
        )
        .reduce((t, a) => t + (a.current ?? 0) * 100, 0);
    // Card payments scheduled before payday — each stream's amount is
    // already the expected payment (statement balance when available).
    let cardPayCount = 0;
    let cardPayTotal = 0;
    let dueCount = 0;
    let dueTotal = 0;
    if (payday.date > today) {
      const windowEnd = shiftDate(payday.date, -1);
      for (const b of bills) {
        const occ = occurrencesBetween(b, today, windowEnd);
        dueCount += occ.length;
        dueTotal += b.amount * occ.length;
      }
      for (const c of cardPays) {
        const occ = occurrencesBetween(c, today, windowEnd);
        cardPayCount += occ.length;
        cardPayTotal += c.amount * occ.length;
      }
    }
    return {
      checking,
      cardPayCount,
      cardPayTotal,
      dueCount,
      dueTotal,
      remainder: checking - dueTotal - cardPayTotal,
    };
  }, [payday, accounts, bills, cardPays, today]);

  const dayItems = useMemo(() => {
    if (!daySheet) return null;
    return {
      charges: monthCharges.get(daySheet) ?? stripCharges.get(daySheet) ?? [],
      isPayday: paydayDates.has(daySheet),
    };
  }, [daySheet, monthCharges, stripCharges, paydayDates]);

  const comingSoon = useMemo(
    () => [...allCharges].sort((a, b) => a.nextDate.localeCompare(b.nextDate)),
    [allCharges],
  );

  const allBills = useMemo(
    () => [...bills].sort((a, b) => b.yearlyAmount - a.yearlyAmount),
    [bills],
  );
  const allCardPays = useMemo(
    () => [...cardPays].sort((a, b) => b.yearlyAmount - a.yearlyAmount),
    [cardPays],
  );

  const dismiss = async (b: RecurringBill) => {
    setMenuBill(null);
    try {
      await updateRecurring(b.id, { dismissed: true });
      await load();
    } catch {
      setError("Couldn't update — try again");
    }
  };

  return (
    <section aria-label="Bills">
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          marginBottom: 12,
        }}
      >
        <h2 style={{ margin: 0, fontSize: 18, flex: 1 }}>Bills</h2>
        <div
          className="segmented bills-view-selector"
          role="tablist"
          aria-label="Bills view"
        >
          <button
            role="tab"
            aria-selected={tab === 'upcoming'}
            className={tab === 'upcoming' ? 'active' : ''}
            onClick={() => setTab('upcoming')}
          >
            Upcoming
          </button>
          <button
            role="tab"
            aria-selected={tab === 'all'}
            className={tab === 'all' ? 'active' : ''}
            onClick={() => setTab('all')}
          >
            All
          </button>
        </div>
        <button
          className="icon-btn"
          aria-label="Add recurring bill"
          onClick={() => setForm({ mode: 'new' })}
          style={{ color: 'var(--accent)' }}
        >
          <Plus size={22} />
        </button>
      </div>

      {error && <ErrorState message={error} />}
      {loading && !data && <Loading />}

      {data && tab === 'upcoming' && (
        <>
          <div className="card" style={{ marginBottom: 12 }}>
            <div
              style={{
                display: 'flex',
                alignItems: 'baseline',
                justifyContent: 'space-between',
                gap: 8,
              }}
            >
              <h3 style={{ margin: 0, fontSize: 16 }}>Coming up</h3>
              <span className="muted" style={{ fontSize: 13 }}>
                {data.next7.count === 0
                  ? 'No charges in the next 7 days'
                  : `${data.next7.count} ${data.next7.count === 1 ? 'charge' : 'charges'}, ${money(data.next7.total)} in the next 7 days`}
              </span>
            </div>

            {/* Two-week strip */}
            <div className="cal-strip" role="grid" aria-label="Next two weeks">
              {stripDays.map((d) => {
                const charges = stripCharges.get(d) ?? [];
                const isToday = d === today;
                const isPay = paydayDates.has(d);
                return (
                  <button
                    key={d}
                    role="gridcell"
                    className={`cal-cell${isToday ? ' cal-today' : ''}`}
                    onClick={() => setDaySheet(d)}
                    aria-label={`${txnDayLabel(d)}${charges.length ? `, ${charges.length} charges` : ''}${isPay ? ', payday' : ''}`}
                  >
                    <span className="cal-dow">
                      {parseDay(d).toLocaleDateString('en-US', {
                        weekday: 'narrow',
                        timeZone: 'UTC',
                      })}
                    </span>
                    <span className="cal-num">{Number(d.slice(8))}</span>
                    <span className="cal-dots">
                      {charges.slice(0, 3).map((b) => (
                        <i key={b.id} />
                      ))}
                      {charges.length > 3 && <i className="cal-more" />}
                    </span>
                    {isPay && <span className="cal-pay">$</span>}
                  </button>
                );
              })}
            </div>

            <button
              className="see-more"
              onClick={() => {
                setCalMonth(today.slice(0, 7));
                setCalExpanded((v) => !v);
              }}
              aria-expanded={calExpanded}
            >
              {calExpanded ? 'Show less' : 'Show month'}
            </button>

            {calExpanded && (
              <div style={{ marginTop: 8 }}>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    marginBottom: 6,
                  }}
                >
                  <button
                    className="icon-btn"
                    aria-label="Previous month"
                    onClick={() => shiftCalMonth(-1)}
                  >
                    <ChevronLeft size={18} />
                  </button>
                  <strong style={{ fontSize: 14 }}>
                    {parseDay(`${calMonth}-01`).toLocaleDateString('en-US', {
                      month: 'long',
                      year: 'numeric',
                      timeZone: 'UTC',
                    })}
                  </strong>
                  <button
                    className="icon-btn"
                    aria-label="Next month"
                    onClick={() => shiftCalMonth(1)}
                  >
                    <ChevronRight size={18} />
                  </button>
                </div>
                <div className="cal-month" role="grid">
                  {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d, i) => (
                    <span key={i} className="cal-dow-head">
                      {d}
                    </span>
                  ))}
                  {monthGrid.map((d, i) =>
                    d === null ? (
                      <span key={i} />
                    ) : (
                      <button
                        key={d}
                        role="gridcell"
                        className={`cal-cell cal-month-cell${
                          d === today ? ' cal-today' : ''
                        }`}
                        onClick={() => setDaySheet(d)}
                        aria-label={txnDayLabel(d)}
                      >
                        <span className="cal-num">{Number(d.slice(8))}</span>
                        <span className="cal-dots">
                          {(monthCharges.get(d) ?? []).slice(0, 3).map((b) => (
                            <i key={b.id} />
                          ))}
                          {(monthCharges.get(d) ?? []).length > 3 && (
                            <i className="cal-more" />
                          )}
                        </span>
                        {paydayDates.has(d) && <span className="cal-pay">$</span>}
                      </button>
                    ),
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Payday view */}
          <div className="card" style={{ marginBottom: 12 }}>
            <label className="switch-row" style={{ fontSize: 14 }}>
              <span style={{ flex: 1 }}>
                <strong>Payday view</strong>
                <span className="muted" style={{ display: 'block', fontSize: 12 }}>
                  See what's safe to spend before your next paycheck.
                </span>
              </span>
              <input
                type="checkbox"
                checked={paydayView}
                onChange={(e) => setPaydayView(e.target.checked)}
              />
            </label>
            {paydayView &&
              (payday && paydayInfo ? (
                <div style={{ marginTop: 12 }}>
                  <div className="payday-hero">
                    <Wallet size={20} aria-hidden />
                    <div>
                      <div style={{ fontSize: 13 }} className="muted">
                        Next payday · {txnDayLabel(payday.date)}
                        {payday.amount != null && ` · ${money(payday.amount)}`}
                      </div>
                      <div style={{ fontSize: 24, fontWeight: 700 }}>
                        {money(paydayInfo.remainder)}
                      </div>
                      <div className="muted" style={{ fontSize: 12 }}>
                        safe to spend
                      </div>
                    </div>
                  </div>
                  <dl className="payday-rows">
                    <div>
                      <dt>Checking balance</dt>
                      <dd>{money(paydayInfo.checking)}</dd>
                    </div>
                    <div>
                      <dt>
                        Bills before payday
                        <span className="muted">
                          {' '}
                          · {paydayInfo.dueCount}{' '}
                          {paydayInfo.dueCount === 1 ? 'charge' : 'charges'}
                        </span>
                      </dt>
                      <dd>−{money(paydayInfo.dueTotal)}</dd>
                    </div>
                    <div>
                      <dt>
                        Card payments
                        <span className="muted">
                          {' '}
                          · {paydayInfo.cardPayCount}{' '}
                          {paydayInfo.cardPayCount === 1
                            ? 'payment'
                            : 'payments'}
                        </span>
                      </dt>
                      <dd>
                        {paydayInfo.cardPayCount === 0
                          ? '—'
                          : `−${money(paydayInfo.cardPayTotal)}`}
                      </dd>
                    </div>
                  </dl>
                  <button
                    className="see-more"
                    onClick={() => setPaydayEdit(true)}
                  >
                    {payday.overridden ? 'Change payday day' : 'Set payday day'}
                  </button>
                </div>
              ) : (
                <div style={{ marginTop: 10 }}>
                  <p className="muted" style={{ margin: '0 0 8px', fontSize: 13 }}>
                    No payday detected yet. It appears once your bank
                    connection reports a paycheck deposit — or set the day
                    yourself.
                  </p>
                  <button
                    className="see-more"
                    onClick={() => setPaydayEdit(true)}
                  >
                    Set payday day
                  </button>
                </div>
              ))}
          </div>

          {!paydayView && (
            <div className="card" style={{ marginBottom: 12, paddingBottom: 0 }}>
              <h3 style={{ margin: '0 0 4px', fontSize: 16 }}>Coming soon</h3>
              {comingSoon.length === 0 ? (
                <p className="muted" style={{ fontSize: 13 }}>
                  No recurring bills yet. Tap + to add one, or sync your bank
                  accounts to detect them automatically.
                </p>
              ) : (
                comingSoon.map((b) => (
                  <BillRow
                    key={b.id}
                    bill={b}
                    today={today}
                    onMenu={() => setMenuBill(b)}
                  />
                ))
              )}
            </div>
          )}
        </>
      )}

      {data && tab === 'all' && (
        <>
          <div className="card" style={{ marginBottom: 12, paddingBottom: 0 }}>
            <h3 style={{ margin: '0 0 4px', fontSize: 16 }}>
              Bills · {allBills.length}
            </h3>
            {allBills.length === 0 && (
              <p className="muted" style={{ fontSize: 13 }}>
                No bills yet — tap + to add one, or sync your bank.
              </p>
            )}
            {allBills.map((b) => (
              <RecurringRow
                key={b.id}
                bill={b}
                onMenu={() => setMenuBill(b)}
              />
            ))}
          </div>
          {allCardPays.length > 0 && (
            <div className="card" style={{ marginBottom: 12, paddingBottom: 0 }}>
              <h3 style={{ margin: '0 0 4px', fontSize: 16 }}>
                Card payments · {allCardPays.length}
              </h3>
              {allCardPays.map((b) => (
                <CardPayRow key={b.id} bill={b} />
              ))}
            </div>
          )}
        </>
      )}

      {/* Day detail sheet */}
      {daySheet && dayItems && (
        <Sheet title={txnDayLabel(daySheet)} onClose={() => setDaySheet(null)}>
          {dayItems.isPayday && (
            <div className="payday-row">
              <Wallet size={18} aria-hidden />
              <span style={{ flex: 1 }}>
                Payday{payday?.amount != null ? ` · ${money(payday.amount)}` : ''}
              </span>
            </div>
          )}
          {dayItems.charges.length === 0 && !dayItems.isPayday && (
            <p className="muted">Nothing due this day.</p>
          )}
          {dayItems.charges.map((b) => (
            <button
              key={b.id}
              className="bill-row bill-row-btn"
              onClick={() => {
                setDaySheet(null);
                setMenuBill(b);
              }}
            >
              <Avatar name={b.cardName ?? b.name} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="bill-name">{b.cardName ?? b.name}</div>
                <div className="muted bill-sub">
                  {b.balancePayment ? 'Card payment · ' : ''}
                  {FREQ_LABELS[b.frequency]}
                </div>
              </div>
              <div className="bill-amount">
                {b.estimated ? '~' : ''}
                {money(b.amount)}
              </div>
            </button>
          ))}
        </Sheet>
      )}

      {/* Overflow menu */}
      {menuBill && (
        <Sheet
          title={menuBill.name}
          onClose={() => setMenuBill(null)}
        >
          <div className="menu-list">
            <button
              className="menu-item"
              onClick={() => {
                const b = menuBill;
                setMenuBill(null);
                setForm({ mode: 'edit', bill: b });
              }}
            >
              <Pencil size={18} aria-hidden /> Edit name and schedule
            </button>
            <button
              className="menu-item"
              onClick={() => {
                const b = menuBill;
                setMenuBill(null);
                setForm({ mode: 'dateamount', bill: b });
              }}
            >
              <CalendarClock size={18} aria-hidden /> Change date or amount
            </button>
            <button
              className="menu-item menu-danger"
              onClick={() => dismiss(menuBill)}
            >
              <Ban size={18} aria-hidden /> Mark not recurring
            </button>
          </div>
        </Sheet>
      )}

      {/* Add / edit bill */}
      {form && (
        <BillForm
          form={form}
          onClose={() => setForm(null)}
          onSaved={async () => {
            setForm(null);
            await load();
          }}
        />
      )}

      {/* Payday day editor */}
      {paydayEdit && (
        <PaydayEditor
          current={data?.paydayDay ?? null}
          onClose={() => setPaydayEdit(false)}
          onSaved={async () => {
            setPaydayEdit(false);
            await load();
          }}
        />
      )}
    </section>
  );
}

// ---------- rows & pieces ----------

function Avatar({ name }: { name: string }) {
  return <span className="bill-avatar" aria-hidden>{initials(name)}</span>;
}

function RecurringRow({
  bill,
  onMenu,
}: {
  bill: RecurringBill;
  onMenu: () => void;
}) {
  const title = bill.cardName ?? bill.name;
  return (
    <div className="bill-row bill-recurring-row">
      <Avatar name={title} />
      <div className="bill-recurring-info">
        <div className="bill-name bill-recurring-name">{title}</div>
        <div className="muted bill-sub">
          {bill.balancePayment ? 'Card payment · ' : ''}
          {FREQ_LABELS[bill.frequency]}
          {bill.estimated ? ' · estimated' : ''}
          {' · next '}
          {txnDayLabel(bill.nextDate)}
          {bill.cardBalance != null &&
            ` · balance ${money(bill.cardBalance)}`}
        </div>
        <div className="bill-recurring-financials">
          <span className="bill-amount">
            {bill.estimated ? '~' : ''}
            {money(bill.amount)}
          </span>
          <span className="muted bill-sub">
            {money(bill.yearlyAmount)}/yr
          </span>
        </div>
        {bill.priceChange && (
          <span className="bill-chip">Went up {money(bill.priceChange.diff)}</span>
        )}
      </div>
      <button
        className="icon-btn"
        aria-label={`Options for ${title}`}
        onClick={onMenu}
      >
        <MoreVertical size={18} />
      </button>
    </div>
  );
}

function CardPayRow({ bill }: { bill: RecurringBill }) {
  const title = bill.cardName ?? bill.name;
  return (
    <div className="bill-row">
      <Avatar name={title} />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div className="bill-name">{title}</div>
        <div className="muted bill-sub">
          next {txnDayLabel(bill.nextDate)}
        </div>
      </div>
      <div className="bill-amount">
        {bill.estimated ? '~' : ''}
        {money(bill.amount)}
      </div>
    </div>
  );
}

function BillRow({
  bill,
  today,
  onMenu,
}: {
  bill: RecurringBill;
  today: string;
  onMenu: () => void;
}) {
  const overdue = bill.nextDate < today;
  const title = bill.cardName ?? bill.name;
  return (
    <div className="bill-row">
      <Avatar name={title} />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div className="bill-name">{title}</div>
        <div className="muted bill-sub">
          {bill.balancePayment ? 'Card payment · ' : ''}
          {overdue ? 'Was due' : relativeLabel(bill.nextDate, today)}
          {bill.estimated ? ' · ~estimated' : ''}
        </div>
      </div>
      <div className="bill-amount">
        {bill.estimated ? '~' : ''}
        {money(bill.amount)}
      </div>
      <button
        className="icon-btn"
        aria-label={`Options for ${bill.name}`}
        onClick={onMenu}
      >
        <MoreVertical size={18} />
      </button>
    </div>
  );
}

// ---------- forms ----------

function BillForm({
  form,
  onClose,
  onSaved,
}: {
  form:
    | { mode: 'new' }
    | { mode: 'edit' | 'dateamount'; bill: RecurringBill };
  onClose: () => void;
  onSaved: () => Promise<void> | void;
}) {
  const existing = form.mode === 'new' ? null : form.bill;
  const [name, setName] = useState(existing?.name ?? '');
  const [amount, setAmount] = useState(
    existing ? (existing.amount / 100).toFixed(2) : '',
  );
  const [frequency, setFrequency] = useState<RecFrequency>(
    existing?.frequency && existing.frequency !== 'unknown'
      ? existing.frequency
      : 'monthly',
  );
  const [date, setDate] = useState(existing?.nextDate ?? todayNY());
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const showMeta = form.mode !== 'dateamount';

  const save = async () => {
    const cents = Math.round(parseFloat(amount) * 100);
    if (form.mode !== 'dateamount' && !name.trim()) {
      setError('Enter a name');
      return;
    }
    if (form.mode === 'dateamount' && !Number.isFinite(cents)) {
      // date-only change is allowed without amount
    } else if (!Number.isFinite(cents) || cents <= 0) {
      setError('Enter an amount');
      return;
    }
    setSaving(true);
    setError('');
    try {
      if (form.mode === 'new') {
        await createRecurring({
          name: name.trim(),
          amountCents: cents,
          frequency,
          date,
        });
      } else {
        const body: Record<string, unknown> = {};
        if (form.mode === 'edit') {
          body.name = name.trim();
          body.frequency = frequency;
        }
        if (Number.isFinite(cents) && cents > 0) body.amountCents = cents;
        body.nextDate = date;
        await updateRecurring(form.bill.id, body);
      }
      await onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save');
      setSaving(false);
    }
  };

  const title =
    form.mode === 'new'
      ? 'New recurring bill'
      : form.mode === 'edit'
        ? 'Edit bill'
        : 'Change date or amount';

  return (
    <Sheet title={title} onClose={onClose}>
      {showMeta && (
        <div className="field">
          <label htmlFor="bill-name">Name</label>
          <input
            id="bill-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Netflix, rent"
          />
        </div>
      )}
      <div className="field">
        <label htmlFor="bill-amount">Amount</label>
        <input
          id="bill-amount"
          inputMode="decimal"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          placeholder="0.00"
        />
      </div>
      {showMeta && (
        <div className="field">
          <label htmlFor="bill-freq">Frequency</label>
          <select
            id="bill-freq"
            value={frequency}
            onChange={(e) => setFrequency(e.target.value as RecFrequency)}
          >
            {EDIT_FREQS.map((f) => (
              <option key={f} value={f}>
                {FREQ_LABELS[f]}
              </option>
            ))}
          </select>
        </div>
      )}
      <div className="field">
        <label htmlFor="bill-date">
          {form.mode === 'new' ? 'First due date' : 'Next due date'}
        </label>
        <input
          id="bill-date"
          type="date"
          value={date}
          onChange={(e) => setDate(e.target.value)}
        />
      </div>
      {error && <p className="error">{error}</p>}
      <button className="btn" onClick={save} disabled={saving}>
        {saving ? 'Saving…' : 'Save'}
      </button>
    </Sheet>
  );
}

function PaydayEditor({
  current,
  onClose,
  onSaved,
}: {
  current: number | null;
  onClose: () => void;
  onSaved: () => Promise<void> | void;
}) {
  const [day, setDay] = useState(current?.toString() ?? '');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const save = async (value: number | null) => {
    setSaving(true);
    setError('');
    try {
      await updateSettings({ paydayDay: value });
      await onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save');
      setSaving(false);
    }
  };

  return (
    <Sheet title="Payday" onClose={onClose}>
      <p className="muted" style={{ fontSize: 13 }}>
        Set the day of the month you get paid (1–31; shorter months use the
        last day). Leave empty to use paydays detected from your bank.
      </p>
      <div className="field">
        <label htmlFor="payday-day">Day of month</label>
        <input
          id="payday-day"
          inputMode="numeric"
          value={day}
          onChange={(e) => setDay(e.target.value.replace(/[^0-9]/g, ''))}
          placeholder="e.g. 15"
        />
      </div>
      {error && <p className="error">{error}</p>}
      <button
        className="btn"
        disabled={saving}
        onClick={() => {
          const n = parseInt(day, 10);
          if (!Number.isFinite(n) || n < 1 || n > 31) {
            setError('Enter a day between 1 and 31');
            return;
          }
          save(n);
        }}
      >
        {saving ? 'Saving…' : 'Save'}
      </button>
      {current != null && (
        <button
          className="btn btn-secondary"
          style={{ marginTop: 8 }}
          disabled={saving}
          onClick={() => save(null)}
        >
          Use detected paydays
        </button>
      )}
    </Sheet>
  );
}
