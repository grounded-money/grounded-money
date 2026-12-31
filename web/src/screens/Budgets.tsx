import { useCallback, useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, PiggyBank, Plus } from 'lucide-react';
import {
  getBudgets,
  putBudgets,
  type BudgetsResponse,
  type FundRow,
} from '../api/budgets';
import { getRecurring, type RecurringResponse } from '../api/recurring';
import { createCategory, updateCategory } from '../api/organize';
import { getCategories, getTransactions } from '../api/transactions';
import { Sheet } from '../components/Sheet';
import { CategoryIcon } from '../components/CategoryIcon';
import { TxnDetail } from '../components/TxnDetail';
import { TxnRow } from '../components/TxnRow';
import { ErrorState, Loading } from '../components/States';
import type { Category, Transaction } from '../types';
import {
  formatMoney,
  monthLabel,
  shiftMonth,
  currentMonthNY,
  txnDayLabel,
} from '../utils/format';

export function Budgets({ onBack }: { onBack?: () => void }) {
  const [month, setMonth] = useState(currentMonthNY());
  const [data, setData] = useState<BudgetsResponse | null>(null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);
  const [selected, setSelected] = useState<{
    row: BudgetsResponse['categories'][number];
  } | null>(null);
  const [fundEditor, setFundEditor] = useState<FundRow | 'new' | null>(null);
  const [recurring, setRecurring] = useState<RecurringResponse | null>(null);

  const load = useCallback(async () => {
    try {
      const [b, r] = await Promise.all([
        getBudgets(month),
        getRecurring().catch(() => null),
      ]);
      setData(b);
      setRecurring(r);
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : "Can't load budgets");
    }
  }, [month]);

  useEffect(() => {
    setData(null);
    load();
  }, [load]);

  const isCurrent = month === currentMonthNY();
  const totals = data?.totals;
  const over = totals?.left != null && totals.left < 0;

  // Recurring bills longer than a month that aren't linked to a fund yet.
  const unfundedBills = (recurring?.bills ?? []).filter(
    (b) =>
      !b.fundCategoryId &&
      !b.balancePayment &&
      (b.frequency === 'bimonthly' ||
        b.frequency === 'quarterly' ||
        b.frequency === 'biannual' ||
        b.frequency === 'yearly' ||
        (b.frequency === 'unknown' && (b.avgDays ?? 0) >= 45)),
  );

  return (
    <section aria-label="Budgets">
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          marginBottom: 12,
        }}
      >
        {onBack && (
          <button className="icon-btn" aria-label="Back" onClick={onBack}>
            <ChevronLeft size={22} />
          </button>
        )}
        <h2 style={{ margin: 0, fontSize: 18, flex: 1 }}>Budgets</h2>
        {isCurrent && (
          <button
            className="btn btn-secondary"
            style={{ minHeight: 36, padding: '6px 12px', fontSize: 14 }}
            onClick={() => setEditing(true)}
          >
            Edit budgets
          </button>
        )}
      </div>

      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 16,
          marginBottom: 12,
        }}
      >
        <button
          className="icon-btn"
          aria-label="Previous month"
          onClick={() => setMonth(shiftMonth(month, -1))}
        >
          <ChevronLeft size={20} />
        </button>
        <strong style={{ minWidth: 140, textAlign: 'center' }}>
          {monthLabel(month)}
        </strong>
        <button
          className="icon-btn"
          aria-label="Next month"
          onClick={() => setMonth(shiftMonth(month, 1))}
          disabled={month >= currentMonthNY()}
        >
          <ChevronRight size={20} />
        </button>
      </div>

      {error && <ErrorState message={error} />}
      {!data && !error && <Loading />}

      {data && totals && (
        <>
          <div className="card" style={{ marginBottom: 12 }}>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'baseline',
              }}
            >
              <span style={{ fontWeight: 600 }}>
                {over
                  ? 'You are over budget'
                  : totals.left == null
                    ? 'No budget set'
                    : 'You are on track'}
              </span>
              {totals.left != null && (
                <span
                  style={{
                    fontSize: 22,
                    fontWeight: 700,
                    color: over ? 'var(--warn)' : 'var(--good)',
                  }}
                >
                  {over
                    ? `${formatMoney(-totals.left, { cents: true })} over`
                    : `${formatMoney(totals.left, { cents: true })} left`}
                </span>
              )}
            </div>
            {totals.limit > 0 && (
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
                      width: `${Math.min(100, (totals.budgetSpent / totals.limit) * 100)}%`,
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
                    fontSize: 13,
                  }}
                >
                  <span>{formatMoney(totals.budgetSpent, { cents: true })} spent</span>
                  <span>{formatMoney(totals.limit, { cents: true })} budget</span>
                </div>
              </>
            )}
            {totals.left != null && data.daysLeft > 0 && (
              <p className="muted" style={{ margin: '8px 0 0', fontSize: 13 }}>
                {totals.left > 0
                  ? `$${Math.max(0, Math.round(totals.left / 100 / data.daysLeft))} a day for ${data.daysLeft} days`
                  : 'Over budget this month. $0 a day left to plan.'}
              </p>
            )}
            {totals.income != null && (
              <p className="muted" style={{ margin: '8px 0 0', fontSize: 13 }}>
                Income {formatMoney(totals.income, { cents: true })}
                {totals.leftForSavings != null &&
                  ` · left for savings ${formatMoney(totals.leftForSavings, { cents: true })}`}
              </p>
            )}
          </div>

          {(totals.netTransfer !== 0 ||
            totals.setAside > 0 ||
            (data.funds ?? []).length > 0 ||
            unfundedBills.length > 0) && (
            <div className="card" style={{ marginBottom: 12 }}>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'baseline',
                  gap: 8,
                }}
              >
                <span style={{ fontWeight: 600 }}>
                  {totals.netTransfer > 0
                    ? 'Move to savings'
                    : totals.netTransfer < 0
                      ? 'Move back to checking'
                      : 'Set aside this month'}
                </span>
                <span
                  style={{
                    fontSize: 22,
                    fontWeight: 700,
                    color:
                      totals.netTransfer < 0 ? 'var(--warn)' : undefined,
                  }}
                >
                  {totals.netTransfer === 0
                    ? formatMoney(0, { cents: true })
                    : `${totals.netTransfer > 0 ? '+' : '−'}${formatMoney(Math.abs(totals.netTransfer), { cents: true })}`}
                </span>
              </div>
              <p className="muted" style={{ margin: '6px 0 0', fontSize: 13 }}>
                {totals.netTransfer > 0
                  ? `Transfer ${formatMoney(totals.netTransfer, { cents: true })} to savings — last month's fund spend is settled.`
                  : totals.netTransfer < 0
                    ? `Transfer ${formatMoney(-totals.netTransfer, { cents: true })} back to checking to cover last month's fund spend.`
                    : totals.setAside > 0
                      ? 'Nothing to move — contributions match last month\u2019s fund spend.'
                      : 'Nothing to set aside this month.'}
              </p>
              {(totals.setAside > 0 || totals.prevFundSpend > 0) && (
                <p className="muted" style={{ margin: '4px 0 0', fontSize: 12 }}>
                  +{formatMoney(totals.setAside, { cents: true })} into funds
                  this month
                  {totals.prevFundSpend > 0 &&
                    ` − ${formatMoney(totals.prevFundSpend, { cents: true })} spent from funds last month`}
                  .
                </p>
              )}
              {unfundedBills.length > 0 && (
                <div style={{ marginTop: 10 }}>
                  <p className="muted" style={{ margin: '0 0 4px', fontSize: 13 }}>
                    {unfundedBills.length} bill
                    {unfundedBills.length === 1 ? '' : 's'} over a month{' '}
                    {unfundedBills.length === 1 ? "isn't" : "aren't"} funded
                    yet — link them from Bills.
                  </p>
                  {unfundedBills.slice(0, 5).map((b) => (
                    <div
                      key={b.id}
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        gap: 8,
                        fontSize: 13,
                        padding: '3px 0',
                      }}
                    >
                      <span style={{ minWidth: 0 }}>{b.name}</span>
                      <span className="muted">
                        {formatMoney(b.amount, { cents: true })} ·{' '}
                        {txnDayLabel(b.nextDate)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="card" style={{ padding: '4px 16px' }}>
            {data.categories.map((c) => (
              <BudgetRowItem
                key={c.key}
                row={c}
                onClick={() => setSelected({ row: c })}
              />
            ))}
          </div>

          <div className="card" style={{ padding: '4px 16px', marginTop: 12 }}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                padding: '10px 0 4px',
              }}
            >
              <PiggyBank size={18} style={{ color: 'var(--accent)', marginRight: 8 }} />
              <h3 style={{ margin: 0, fontSize: 15, fontWeight: 600, flex: 1 }}>
                Irregular expense funds
              </h3>
              <button
                className="icon-btn"
                aria-label="Add fund"
                onClick={() => setFundEditor('new')}
                style={{ color: 'var(--accent)' }}
              >
                <Plus size={20} />
              </button>
            </div>
            {(data.funds ?? []).length === 0 && (
              <p className="muted" style={{ margin: '4px 0 10px', fontSize: 13 }}>
                Set aside money each month for big occasional costs — car
                repairs, holidays, vet bills.
              </p>
            )}
            {(data.funds ?? []).map((f) => (
              <FundRowItem key={f.categoryId} fund={f} onClick={() => setFundEditor(f)} />
            ))}
          </div>
        </>
      )}

      {editing && (
        <ManageBudget
          month={currentMonthNY()}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            load();
          }}
        />
      )}
      {selected && (
        <CategoryTxns
          month={month}
          row={selected.row}
          onClose={() => setSelected(null)}
          onChanged={load}
        />
      )}
      {fundEditor && (
        <FundEditor
          fund={fundEditor === 'new' ? null : fundEditor}
          defaultStart={month}
          onClose={() => setFundEditor(null)}
          onSaved={() => {
            setFundEditor(null);
            load();
          }}
        />
      )}
    </section>
  );
}

const FUND_WARNINGS: Record<string, string> = {
  'no-bill': 'Auto fund — link a bill from Bills to start saving',
  'no-amount': 'Linked bill has no amount yet',
  'multi-bill': 'Auto funds support one bill — switch to manual',
};

function FundRowItem({ fund, onClick }: { fund: FundRow; onClick: () => void }) {
  const pct =
    fund.target != null && fund.target > 0
      ? Math.min(100, (fund.saved / fund.target) * 100)
      : null;
  return (
    <button
      onClick={onClick}
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        padding: '10px 0',
        borderBottom: '1px solid var(--line)',
        minHeight: 48,
        width: '100%',
        textAlign: 'left',
      }}
    >
      <CategoryIcon icon={fund.icon} color={fund.color} size={34} />
      <span style={{ flex: 1, minWidth: 0 }}>
        <span style={{ display: 'block', fontSize: 15 }}>{fund.name}</span>
        <span className="muted" style={{ fontSize: 12 }}>
          {fund.mode === 'auto' ? 'Auto · ' : ''}
          {formatMoney(fund.monthlyContribution, { cents: true })} a month
          {fund.target != null &&
            ` · ${fund.mode === 'auto' ? 'bill' : 'target'} ${formatMoney(fund.target, { cents: true })}`}
        </span>
        {fund.linkedBills.length > 0 && (
          <span className="muted" style={{ display: 'block', fontSize: 12 }}>
            {fund.linkedBills.map((b) => b.name).join(', ')}
          </span>
        )}
        {fund.warning && (
          <span
            className="muted"
            style={{ display: 'block', fontSize: 12, color: 'var(--warn)' }}
          >
            {FUND_WARNINGS[fund.warning] ?? fund.warning}
          </span>
        )}
        {pct != null && (
          <span
            style={{
              display: 'block',
              height: 4,
              borderRadius: 2,
              background: 'var(--bg)',
              marginTop: 4,
              overflow: 'hidden',
            }}
          >
            <span
              style={{
                display: 'block',
                height: '100%',
                width: `${pct}%`,
                background: 'var(--accent)',
                borderRadius: 2,
              }}
            />
          </span>
        )}
      </span>
      <span
        style={{
          fontWeight: 600,
          fontSize: 14,
          color: fund.saved < 0 ? 'var(--warn)' : undefined,
        }}
      >
        {formatMoney(fund.saved, { cents: true })} saved
      </span>
    </button>
  );
}

// ---------------- Fund editor ----------------

function FundEditor({
  fund,
  defaultStart,
  onClose,
  onSaved,
}: {
  fund: FundRow | null;
  defaultStart: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState(fund?.name ?? '');
  const [mode, setMode] = useState<'manual' | 'auto'>(fund?.mode ?? 'manual');
  const [monthly, setMonthly] = useState(
    fund ? (fund.monthlyContribution / 100).toFixed(2) : '',
  );
  const [target, setTarget] = useState(
    fund?.target != null ? (fund.target / 100).toFixed(2) : '',
  );
  const [start, setStart] = useState(fund?.fundStart ?? defaultStart);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const toCents = (v: string) => {
    const n = v.trim() === '' ? null : parseFloat(v);
    if (n !== null && (!Number.isFinite(n) || n < 0)) return 'invalid';
    return n === null ? null : Math.round(n * 100);
  };

  const save = async () => {
    const fundMonthly = toCents(monthly);
    const fundTarget = toCents(target);
    if (fundMonthly === 'invalid' || fundTarget === 'invalid') {
      setError('Amounts must be non-negative numbers');
      return;
    }
    if (!name.trim()) {
      setError('Name is required');
      return;
    }
    setSaving(true);
    setError('');
    try {
      if (fund) {
        await updateCategory(fund.categoryId, {
          name: name.trim(),
          fundMode: mode,
          fundMonthly,
          fundTarget,
          fundStart: start || null,
        });
      } else {
        await createCategory({
          name: name.trim(),
          group: 'spending',
          icon: 'piggy-bank',
          color: '#8FA8FF',
          fund: true,
          fundMode: mode,
          fundMonthly,
          fundTarget,
          fundStart: start || null,
        });
      }
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save');
      setSaving(false);
    }
  };

  const stopFund = async () => {
    if (!fund) return;
    setSaving(true);
    setError('');
    try {
      await updateCategory(fund.categoryId, { fund: false });
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not update');
      setSaving(false);
    }
  };

  return (
    <Sheet title={fund ? 'Edit fund' : 'New fund'} onClose={onClose}>
      <div className="field">
        <label htmlFor="fund-name">Name</label>
        <input
          id="fund-name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="e.g. Car repairs"
        />
      </div>
      <div className="field">
        <label>Contribution</label>
        <div className="segmented" role="tablist" aria-label="Contribution mode">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'manual'}
            className={mode === 'manual' ? 'active' : ''}
            onClick={() => setMode('manual')}
          >
            Manual
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'auto'}
            className={mode === 'auto' ? 'active' : ''}
            onClick={() => setMode('auto')}
          >
            Auto from bill
          </button>
        </div>
      </div>
      {mode === 'manual' ? (
        <>
          <div className="field">
            <label htmlFor="fund-monthly">Monthly contribution ($)</label>
            <input
              id="fund-monthly"
              inputMode="decimal"
              value={monthly}
              onChange={(e) => setMonthly(e.target.value)}
              placeholder="50.00"
            />
          </div>
          <div className="field">
            <label htmlFor="fund-target">Target amount ($, optional)</label>
            <input
              id="fund-target"
              inputMode="decimal"
              value={target}
              onChange={(e) => setTarget(e.target.value)}
              placeholder="600.00"
            />
          </div>
        </>
      ) : (
        <p className="muted" style={{ fontSize: 13, margin: '0 0 8px' }}>
          {fund?.linkedBills?.length
            ? `Each month saves what's needed to cover ${fund.linkedBills[0].name} by its next due date${fund.linkedBills.length > 1 ? ` (+${fund.linkedBills.length - 1} more)` : ''}. This month: ${formatMoney(fund.monthlyContribution, { cents: true })}.`
            : 'Link a bill from the Bills tab and this fund will save exactly what\u2019s needed each month.'}
        </p>
      )}
      {mode === 'manual' && fund?.suggestedMonthly != null && (
        <p className="muted" style={{ fontSize: 13, margin: '0 0 8px' }}>
          Needed for {fund.linkedBills[0]?.name ?? 'the linked bill'}:{' '}
          {formatMoney(fund.suggestedMonthly, { cents: true })}/mo to be ready
          by {txnDayLabel(fund.linkedBills[0]?.nextDate ?? '')}.
        </p>
      )}
      {fund?.linkedBills && fund.linkedBills.length > 0 && (
        <div className="field">
          <label>Linked bills</label>
          {fund.linkedBills.map((b) => (
            <p key={b.id} className="muted" style={{ fontSize: 13, margin: '2px 0' }}>
              {b.name} · {formatMoney(b.amount, { cents: true })} · next{' '}
              {txnDayLabel(b.nextDate)} — unlink from the bill in Bills
            </p>
          ))}
        </div>
      )}
      <div className="field">
        <label htmlFor="fund-start">Saving since (month)</label>
        <input
          id="fund-start"
          type="month"
          value={start}
          onChange={(e) => setStart(e.target.value)}
        />
      </div>
      {fund && (
        <p className="muted" style={{ fontSize: 13 }}>
          {formatMoney(fund.saved, { cents: true })} saved so far
          {fund.spent > 0 &&
            ` · ${formatMoney(fund.spent, { cents: true })} spent from this fund`}
          . Spending in this category comes out of the fund, not your monthly
          budget.
        </p>
      )}
      {!fund && (
        <p className="muted" style={{ fontSize: 13 }}>
          Transactions you categorize here count as spending from the fund.
        </p>
      )}
      {error && <p className="error">{error}</p>}
      <button className="btn" onClick={save} disabled={saving}>
        {saving ? 'Saving…' : fund ? 'Save fund' : 'Add fund'}
      </button>
      {fund && (
        <button
          className="btn btn-secondary"
          onClick={stopFund}
          disabled={saving}
          style={{ marginTop: 8 }}
        >
          Stop being a fund
        </button>
      )}
    </Sheet>
  );
}

function BudgetRowItem({
  row,
  onClick,
}: {
  row: BudgetsResponse['categories'][number];
  onClick: () => void;
}) {
  const over = row.left != null && row.left < 0;
  return (
    <button
      onClick={onClick}
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        padding: '10px 0',
        borderBottom: '1px solid var(--line)',
        minHeight: 48,
        width: '100%',
        textAlign: 'left',
      }}
    >
      <CategoryIcon icon={row.icon} color={row.color} size={34} />
      <span style={{ flex: 1, minWidth: 0 }}>
        <span style={{ display: 'block', fontSize: 15 }}>{row.name}</span>
        <span className="muted" style={{ fontSize: 12 }}>
          {formatMoney(row.budgetSpent, { cents: true })} spent
          {row.limit == null && ' · no limit'}
        </span>
      </span>
      {row.left != null && (
        <span
          style={{
            fontWeight: 600,
            color: over ? 'var(--warn)' : 'var(--muted)',
            fontSize: 14,
          }}
        >
          {over
            ? `${formatMoney(-row.left, { cents: true })} over`
            : `${formatMoney(row.left, { cents: true })} left`}
        </span>
      )}
    </button>
  );
}

function CategoryTxns({
  month,
  row,
  onClose,
  onChanged,
}: {
  month: string;
  row: BudgetsResponse['categories'][number];
  onClose: () => void;
  onChanged: () => void;
}) {
  const [txns, setTxns] = useState<Transaction[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [detail, setDetail] = useState<Transaction | null>(null);
  const [error, setError] = useState('');
  const isGroup = row.group === 'bills';

  const load = useCallback(async () => {
    try {
      const [t, c] = await Promise.all([
        getTransactions({
          month,
          ...(isGroup ? { group: 'bills' } : { categoryId: row.categoryId! }),
          limit: 500,
        }),
        getCategories(),
      ]);
      setTxns(t.transactions);
      setCategories(c.categories);
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : "Can't load transactions");
    }
  }, [month, isGroup, row.categoryId]);

  useEffect(() => {
    load();
  }, [load]);

  const catById = new Map(categories.map((c) => [c.id, c] as const));

  return (
    <Sheet title={row.name} onClose={onClose}>
      {error && <p className="error">{error}</p>}
      <p className="muted" style={{ fontSize: 13, margin: '0 0 8px' }}>
        {monthLabel(month)} · {txns.length} transaction
        {txns.length === 1 ? '' : 's'}
        {row.limit != null &&
          ` · ${formatMoney(row.budgetSpent, { cents: true })} of ${formatMoney(row.limit, { cents: true })}`}
      </p>
      {txns.length === 0 && !error && (
        <p className="muted">No transactions in this category this month.</p>
      )}
      {txns.map((t) => (
        <TxnRow
          key={t.id}
          txn={t}
          category={catById.get(t.categoryId)}
          onClick={() => setDetail(t)}
        />
      ))}
      {detail && (
        <TxnDetail
          txn={detail}
          categories={categories}
          onClose={() => setDetail(null)}
          onUpdated={(updated) => {
            setDetail(updated);
            setTxns((list) => list.map((x) => (x.id === updated.id ? updated : x)));
            onChanged();
          }}
          onDeleted={() => {
            setDetail(null);
            setTxns((list) => list.filter((x) => x.id !== detail.id));
            onChanged();
          }}
        />
      )}
    </Sheet>
  );
}

// ---------------- Manage budget ----------------

export function ManageBudget({
  month,
  onClose,
  onSaved,
}: {
  month: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [current, setCurrent] = useState<BudgetsResponse | null>(null);
  const [prev, setPrev] = useState<BudgetsResponse | null>(null);
  const [income, setIncome] = useState('');
  const [limits, setLimits] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    Promise.all([getBudgets(month), getBudgets(shiftMonth(month, -1))])
      .then(([c, p]) => {
        setCurrent(c);
        setPrev(p);
        setIncome(
          c.income != null ? (c.income / 100).toFixed(2) : '',
        );
        const l: Record<string, string> = {};
        for (const r of c.categories) {
          l[r.key] = r.limit != null ? (r.limit / 100).toFixed(2) : '';
        }
        setLimits(l);
      })
      .catch((e) =>
        setError(e instanceof Error ? e.message : 'Could not load budgets'),
      );
  }, [month]);

  const prevActual = (key: string) =>
    prev?.categories.find((c) => c.key === key)?.budgetSpent ?? null;

  const save = async () => {
    setSaving(true);
    setError('');
    try {
      const body: {
        income?: number | null;
        limits: Record<string, number | null>;
      } = { limits: {} };
      const inc = income.trim() === '' ? null : parseFloat(income);
      if (inc !== null && (!Number.isFinite(inc) || inc < 0)) {
        throw new Error('Income must be a non-negative number');
      }
      body.income = inc;
      for (const [key, v] of Object.entries(limits)) {
        const n = v.trim() === '' ? null : parseFloat(v);
        if (n !== null && (!Number.isFinite(n) || n < 0)) {
          throw new Error(`Invalid amount for ${key}`);
        }
        body.limits[key] = n;
      }
      await putBudgets(month, body);
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save');
      setSaving(false);
    }
  };

  const spendingCats = current?.categories.filter((c) => c.group === 'spending') ?? [];
  const bills = current?.categories.find((c) => c.group === 'bills');
  const fundTotal = (current?.funds ?? [])
    .filter((f) => !f.fundStart || f.fundStart <= month)
    .reduce((t, f) => t + f.monthlyContribution, 0);
  const totalLimit =
    Object.values(limits).reduce(
      (t, v) => t + (v.trim() === '' ? 0 : parseFloat(v) || 0),
      0,
    ) + fundTotal / 100;
  const incNum = income.trim() === '' ? 0 : parseFloat(income) || 0;
  const leftForSavings = incNum - totalLimit;

  return (
    <Sheet title="Manage budget" onClose={onClose}>
      {!current ? (
        <Loading />
      ) : (
        <>
          <AmountRow
            label="Income (expected monthly)"
            actual={prev?.incomeActual ?? null}
            value={income}
            onChange={setIncome}
          />

          <div className="muted" style={{ fontSize: 13, margin: '14px 0 4px' }}>
            Budget breakdown
          </div>
          {bills && (
            <AmountRow
              label={bills.name}
              actual={prevActual(bills.key)}
              value={limits[bills.key] ?? ''}
              onChange={(v) => setLimits({ ...limits, [bills.key]: v })}
            />
          )}
          <div className="muted" style={{ fontSize: 13, margin: '10px 0 4px' }}>
            Spending
          </div>
          {spendingCats.map((c) => (
            <AmountRow
              key={c.key}
              label={c.name}
              actual={prevActual(c.key)}
              value={limits[c.key] ?? ''}
              onChange={(v) => setLimits({ ...limits, [c.key]: v })}
            />
          ))}
          {fundTotal > 0 && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                padding: '8px 0',
                borderBottom: '1px solid var(--line)',
              }}
            >
              <span style={{ flex: 1 }}>
                <span style={{ display: 'block', fontSize: 15 }}>
                  Irregular expense funds
                </span>
                <span className="muted" style={{ fontSize: 12 }}>
                  Set per fund on the Budgets screen
                </span>
              </span>
              <span style={{ fontWeight: 600 }}>
                {formatMoney(fundTotal, { cents: true })}
              </span>
            </div>
          )}

          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              padding: '12px 0',
              borderTop: '1px solid var(--line)',
              marginTop: 8,
              fontWeight: 600,
            }}
          >
            <span>Total budget</span>
            <span>{formatMoney(Math.round(totalLimit * 100), { cents: true })}</span>
          </div>
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              padding: '8px 0 12px',
              color: leftForSavings < 0 ? 'var(--warn)' : undefined,
            }}
          >
            <span>Left for savings</span>
            <span>{formatMoney(Math.round(leftForSavings * 100), { cents: true })}</span>
          </div>
          <p className="muted" style={{ fontSize: 12, margin: '0 0 8px' }}>
            Edits apply from {monthLabel(month)} onward; past months keep their
            limits.
          </p>
          {error && <p className="error">{error}</p>}
          <button className="btn" onClick={save} disabled={saving}>
            {saving ? 'Saving…' : 'Save budget'}
          </button>
        </>
      )}
    </Sheet>
  );
}

function AmountRow({
  label,
  actual,
  value,
  onChange,
}: {
  label: string;
  actual: number | null;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        padding: '8px 0',
        borderBottom: '1px solid var(--line)',
      }}
    >
      <span style={{ flex: 1, minWidth: 0 }}>
        <span style={{ display: 'block', fontSize: 15 }}>{label}</span>
        <span className="muted" style={{ fontSize: 12 }}>
          Last month:{' '}
          {actual == null ? '—' : formatMoney(actual, { cents: true })}
        </span>
      </span>
      <span style={{ color: 'var(--muted)' }}>$</span>
      <input
        inputMode="decimal"
        value={value}
        placeholder="0.00"
        aria-label={`${label} budget`}
        onChange={(e) => onChange(e.target.value)}
        style={{
          width: 90,
          background: 'var(--bg)',
          border: '1px solid var(--line)',
          borderRadius: 10,
          padding: '10px 12px',
          fontSize: 16,
          minHeight: 44,
        }}
      />
    </div>
  );
}
