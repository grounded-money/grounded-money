import { useCallback, useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { getBudgets, putBudgets, type BudgetsResponse } from '../api/budgets';
import { getCategories, getTransactions } from '../api/transactions';
import { Sheet } from '../components/Sheet';
import { CategoryIcon } from '../components/CategoryIcon';
import { TxnDetail } from '../components/TxnDetail';
import { TxnRow } from '../components/TxnRow';
import type { Category, Transaction } from '../types';
import {
  formatMoney,
  monthLabel,
  shiftMonth,
  currentMonthNY,
} from '../utils/format';

export function Budgets({ onBack }: { onBack?: () => void }) {
  const [month, setMonth] = useState(currentMonthNY());
  const [data, setData] = useState<BudgetsResponse | null>(null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);
  const [selected, setSelected] = useState<{
    row: BudgetsResponse['categories'][number];
  } | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await getBudgets(month));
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

      {error && <p className="error">{error}</p>}
      {!data && !error && <p className="muted">Loading…</p>}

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

          <div className="card" style={{ padding: '4px 16px' }}>
            {data.categories.map((c) => (
              <BudgetRowItem
                key={c.key}
                row={c}
                onClick={() => setSelected({ row: c })}
              />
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
    </section>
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
  const totalLimit = Object.values(limits).reduce(
    (t, v) => t + (v.trim() === '' ? 0 : parseFloat(v) || 0),
    0,
  );
  const incNum = income.trim() === '' ? 0 : parseFloat(income) || 0;
  const leftForSavings = incNum - totalLimit;

  return (
    <Sheet title="Manage budget" onClose={onClose}>
      {!current ? (
        <p className="muted">Loading…</p>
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
