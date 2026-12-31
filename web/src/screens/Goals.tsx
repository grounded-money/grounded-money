import { useCallback, useEffect, useState } from 'react';
import { ChevronLeft, Pencil, Plus, Trash2 } from 'lucide-react';
import {
  createGoal,
  deleteGoal,
  getGoals,
  updateGoal,
  type Goal,
  type GoalBody,
} from '../api/goals';
import { getBudgets, type FundRow } from '../api/budgets';
import { getAccounts } from '../api/plaid';
import { CategoryIcon } from '../components/CategoryIcon';
import { GoalChart } from '../components/charts';
import { Sheet } from '../components/Sheet';
import type { Account } from '../types';
import { formatMoney, monthLabel, todayNY, currentMonthNY } from '../utils/format';
import { EmptyState, ErrorState, Loading } from '../components/States';

const money = (cents: number | null | undefined) =>
  formatMoney(cents ?? 0, { cents: true });

export function Goals({
  onBack,
  onOpenBudgets,
}: {
  onBack?: () => void;
  onOpenBudgets?: () => void;
}) {
  const [goals, setGoals] = useState<Goal[] | null>(null);
  const [funds, setFunds] = useState<FundRow[]>([]);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<Goal | 'new' | null>(null);

  const load = useCallback(async () => {
    setGoals(null);
    try {
      const res = await getGoals();
      setGoals(res.goals);
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : "Can't load goals");
    }
    getBudgets(currentMonthNY())
      .then((b) => setFunds(b.funds ?? []))
      .catch(() => {});
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const totalSaved = (goals ?? []).reduce((t, g) => t + g.saved, 0);
  const totalTarget = (goals ?? []).reduce((t, g) => t + g.target, 0);

  return (
    <section aria-label="Goals and funds">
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
        <h2 style={{ margin: 0, fontSize: 18, flex: 1 }}>Goals</h2>
        <button
          className="icon-btn"
          aria-label="Add goal"
          onClick={() => setEditing('new')}
          style={{ color: 'var(--accent)' }}
        >
          <Plus size={22} />
        </button>
      </div>

      {error && <ErrorState message={error} />}
      {!goals && !error && <Loading />}
      {goals?.length === 0 && (
        <EmptyState title="No goals yet">
          Tap + to add one — pick a target, a date, and track what you've saved
          toward it.
        </EmptyState>
      )}

      {goals && goals.length > 0 && (
        <div className="card" style={{ marginBottom: 12 }}>
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'baseline',
            }}
          >
            <span style={{ fontWeight: 600 }}>All goals</span>
            <span style={{ fontSize: 18, fontWeight: 700 }}>
              {money(totalSaved)}{' '}
              <span className="muted" style={{ fontSize: 13, fontWeight: 400 }}>
                of {money(totalTarget)}
              </span>
            </span>
          </div>
        </div>
      )}

      {goals && goals.length > 0 && (
        <div className="duo">
          {goals.map((g) => (
            <GoalCard key={g.id} goal={g} onEdit={() => setEditing(g)} />
          ))}
        </div>
      )}

      <FundsSection funds={funds} onManage={onOpenBudgets} />

      {editing && (
        <GoalEditor
          goal={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            load();
          }}
          onDeleted={() => {
            setEditing(null);
            load();
          }}
        />
      )}
    </section>
  );
}

function FundsSection({
  funds,
  onManage,
}: {
  funds: FundRow[];
  onManage?: () => void;
}) {
  if (funds.length === 0) return null;
  return (
    <div className="card" style={{ marginTop: 4 }}>
      <h3 style={{ margin: '0 0 8px', fontSize: 15, fontWeight: 600 }}>
        Irregular expense funds
      </h3>
      {funds.map((f) => (
        <div
          key={f.categoryId}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            padding: '8px 0',
            borderTop: '1px solid var(--line)',
          }}
        >
          <CategoryIcon icon={f.icon} color={f.color} size={30} />
          <span style={{ flex: 1, minWidth: 0 }}>
            <span style={{ display: 'block', fontSize: 15 }}>{f.name}</span>
            <span className="muted" style={{ fontSize: 12 }}>
              {money(f.monthlyContribution)} a month
              {f.target != null && ` · target ${money(f.target)}`}
            </span>
          </span>
          <span style={{ fontWeight: 600 }}>{money(f.saved)} saved</span>
        </div>
      ))}
      {onManage && (
        <button
          onClick={onManage}
          style={{
            color: 'var(--accent)',
            fontSize: 14,
            marginTop: 8,
            minHeight: 44,
          }}
        >
          Manage funds in Budgets
        </button>
      )}
    </div>
  );
}

function goalSourceLabel(goal: Goal) {
  const parts = [...(goal.accountNames ?? [])];
  if ((goal.savedAmount ?? 0) > 0) parts.push('manual entry');
  return parts.length > 0 ? `Saved in ${parts.join(' + ')}` : 'Saved manually';
}

function GoalCard({ goal, onEdit }: { goal: Goal; onEdit: () => void }) {
  const pct = goal.target > 0 ? Math.min(100, (goal.saved / goal.target) * 100) : 0;
  return (
    <div className="card" style={{ marginBottom: 12 }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 10,
          marginBottom: 8,
        }}
      >
        <CategoryIcon
          icon="target"
          color={goal.color ?? 'var(--accent)'}
          size={34}
        />
        <span style={{ flex: 1, minWidth: 0 }}>
          <span
            style={{
              display: 'block',
              fontSize: 16,
              fontWeight: 600,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {goal.name}
          </span>
          <span className="muted" style={{ fontSize: 12 }}>
            {goalSourceLabel(goal)} · by {monthLabel(goal.targetDate.slice(0, 7))}
          </span>
        </span>
        <button
          className="icon-btn"
          aria-label={`Edit ${goal.name}`}
          onClick={onEdit}
        >
          <Pencil size={18} />
        </button>
      </div>

      <div
        style={{
          height: 8,
          borderRadius: 4,
          background: 'var(--bg)',
          overflow: 'hidden',
          marginBottom: 6,
        }}
      >
        <div
          style={{
            height: '100%',
            width: `${pct}%`,
            background: 'var(--accent)',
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
          marginBottom: 8,
        }}
      >
        <span>
          {money(goal.saved)} of {money(goal.target)}
        </span>
        <span>{Math.round(pct)}%</span>
      </div>

      <GoalChart
        points={goal.series}
        target={goal.target}
        startDate={goal.startDate}
        targetDate={goal.targetDate}
      />

      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'baseline',
          marginTop: 8,
          fontSize: 13,
        }}
      >
        <span>
          <strong>{money(goal.toGo)}</strong>{' '}
          <span className="muted">to go</span>
        </span>
        <span className="muted">
          {money(goal.neededPerMonth)} a month needed
        </span>
      </div>
      <p
        style={{
          margin: '6px 0 0',
          fontSize: 13,
          color: goal.onTrack ? 'var(--good)' : 'var(--warn)',
        }}
      >
        {goal.onTrack
          ? 'On track'
          : `${money(goal.behindBy)} behind plan`}
      </p>
    </div>
  );
}

function GoalEditor({
  goal,
  onClose,
  onSaved,
  onDeleted,
}: {
  goal: Goal | null;
  onClose: () => void;
  onSaved: () => void;
  onDeleted: () => void;
}) {
  const [name, setName] = useState(goal?.name ?? '');
  const [target, setTarget] = useState(
    goal ? (goal.target / 100).toFixed(2) : '',
  );
  const [startDate, setStartDate] = useState(goal?.startDate ?? todayNY());
  const [targetDate, setTargetDate] = useState(goal?.targetDate ?? '');
  const [saved, setSaved] = useState(
    goal?.savedAmount != null ? (goal.savedAmount / 100).toFixed(2) : '',
  );
  const [linkedIds, setLinkedIds] = useState<string[]>(goal?.accountIds ?? []);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  useEffect(() => {
    getAccounts()
      .then((r) =>
        setAccounts(
          r.accounts.filter(
            (a) => a.manualKind !== 'debt' && a.type !== 'credit' && a.type !== 'loan',
          ),
        ),
      )
      .catch(() => {});
  }, []);

  const linkedAccounts = linkedIds
    .map((id) => accounts.find((a) => a.SK === id))
    .filter((a): a is Account => a != null);
  const availableAccounts = accounts.filter(
    (a) => a.current != null && !linkedIds.includes(a.SK),
  );

  const save = async () => {
    const body: GoalBody = {
      name: name.trim(),
      target: parseFloat(target),
      startDate,
      targetDate,
      savedAmount: saved.trim() === '' ? 0 : parseFloat(saved),
      accountIds: linkedIds,
    };
    if (!body.name) {
      setError('Name is required');
      return;
    }
    if (!Number.isFinite(body.target!) || body.target! <= 0) {
      setError('Target must be a positive amount');
      return;
    }
    if (!targetDate) {
      setError('Pick a target date');
      return;
    }
    setSaving(true);
    setError('');
    try {
      if (goal) await updateGoal(goal.id, body);
      else await createGoal(body);
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save');
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!goal) return;
    if (!confirmingDelete) {
      setConfirmingDelete(true);
      return;
    }
    setSaving(true);
    try {
      await deleteGoal(goal.id);
      onDeleted();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not delete');
      setSaving(false);
      setConfirmingDelete(false);
    }
  };

  return (
    <Sheet title={goal ? 'Edit goal' : 'New goal'} onClose={onClose}>
      <div className="field">
        <label htmlFor="goal-name">Name</label>
        <input
          id="goal-name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="e.g. Emergency fund"
        />
      </div>
      <div className="field">
        <label htmlFor="goal-target">Target amount ($)</label>
        <input
          id="goal-target"
          inputMode="decimal"
          value={target}
          onChange={(e) => setTarget(e.target.value)}
          placeholder="1200.00"
        />
      </div>
      <div style={{ display: 'flex', gap: 12 }}>
        <div className="field" style={{ flex: 1 }}>
          <label htmlFor="goal-start">Start date</label>
          <input
            id="goal-start"
            type="date"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
          />
        </div>
        <div className="field" style={{ flex: 1 }}>
          <label htmlFor="goal-target-date">Target date</label>
          <input
            id="goal-target-date"
            type="date"
            value={targetDate}
            onChange={(e) => setTargetDate(e.target.value)}
          />
        </div>
      </div>

      <div className="muted" style={{ fontSize: 13, margin: '8px 0 6px' }}>
        Saved money
      </div>
      <div className="field">
        <label htmlFor="goal-saved">Saved by hand ($)</label>
        <input
          id="goal-saved"
          inputMode="decimal"
          value={saved}
          onChange={(e) => setSaved(e.target.value)}
          placeholder="0.00"
        />
      </div>
      <div className="field">
        <label htmlFor="goal-accounts">Linked accounts</label>
        <select
          id="goal-accounts"
          value=""
          onChange={(e) => {
            if (e.target.value) {
              setLinkedIds((ids) => [...ids, e.target.value]);
            }
          }}
        >
          <option value="">
            {availableAccounts.length > 0
              ? 'Add an account…'
              : 'No more accounts to link'}
          </option>
          {availableAccounts.map((a) => (
            <option key={a.SK} value={a.SK}>
              {a.nickname}
              {a.mask ? ` ···${a.mask}` : ''} — {money(Math.round((a.current ?? 0) * 100))}
            </option>
          ))}
        </select>
        <p className="muted" style={{ fontSize: 12, margin: '6px 0 0' }}>
          Each linked account's full balance counts toward this goal.
        </p>
      </div>
      {linkedAccounts.length > 0 && (
        <div
          className="card"
          style={{ padding: '4px 16px', marginBottom: 12 }}
        >
          {linkedAccounts.map((a, i) => (
            <div
              key={a.SK}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 10,
                padding: '8px 0',
                borderBottom:
                  i === linkedAccounts.length - 1
                    ? 'none'
                    : '1px solid var(--line)',
                minHeight: 44,
              }}
            >
              <span style={{ flex: 1, minWidth: 0, fontSize: 15 }}>
                {a.nickname}
                {a.mask ? ` ···${a.mask}` : ''}
                <span className="muted" style={{ fontSize: 12 }}>
                  {' '}
                  — {money(Math.round((a.current ?? 0) * 100))}
                </span>
              </span>
              <button
                className="icon-btn"
                aria-label={`Unlink ${a.nickname}`}
                onClick={() =>
                  setLinkedIds((ids) => ids.filter((id) => id !== a.SK))
                }
              >
                <Trash2 size={16} />
              </button>
            </div>
          ))}
        </div>
      )}

      {goal && (
        <p className="muted" style={{ fontSize: 12, margin: '12px 0 0' }}>
          Currently {money(goal.saved)} saved
          {goalSourceLabel(goal) !== 'Saved manually'
            ? ` (${goalSourceLabel(goal).replace(/^Saved in /, '')})`
            : ''}
          .
        </p>
      )}

      {error && <p className="error">{error}</p>}
      <button className="btn" onClick={save} disabled={saving}>
        {saving ? 'Saving…' : goal ? 'Save goal' : 'Add goal'}
      </button>
      {goal && (
        <button
          className="btn btn-secondary"
          onClick={remove}
          disabled={saving}
          style={{
            marginTop: 8,
            color: confirmingDelete ? 'var(--warn)' : undefined,
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
          }}
        >
          <Trash2 size={16} />
          {confirmingDelete ? 'Tap again to delete' : 'Delete goal'}
        </button>
      )}
    </Sheet>
  );
}
