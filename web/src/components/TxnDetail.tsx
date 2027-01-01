import { useEffect, useState } from 'react';
import { Plus, X } from 'lucide-react';
import {
  createRuleForMerchant,
  deleteTransaction,
  putSplits,
  updateTransaction,
} from '../api/transactions';
import { getTags as fetchTagRecords } from '../api/organize';
import { CategoryPicker } from './CategoryPicker';
import { formatMoney } from '../utils/format';
import type {
  Category,
  IgnoreState,
  SplitPart,
  Transaction,
  TransactionPatch,
} from '../types';

type SaveState = 'idle' | 'saving' | 'saved' | 'error';

const IGNORE_OPTIONS: { value: IgnoreState; label: string }[] = [
  { value: 'none', label: 'No' },
  { value: 'budget', label: 'From budgets' },
  { value: 'everything', label: 'From everything' },
];

// For excluded-group categories, 'none' and 'budget' are equivalent (they
// never reach budget math anyway), so the only real choice is whether the
// transaction still shows up in reports/watchlists.
const EXCLUDED_IGNORE_OPTIONS: { value: IgnoreState; label: string }[] = [
  { value: 'none', label: 'In reports' },
  { value: 'everything', label: 'Hidden' },
];

export function TxnDetail({
  txn,
  categories,
  reviewMode,
  onClose,
  onUpdated,
  onDeleted,
}: {
  txn: Transaction;
  categories: Category[];
  reviewMode?: boolean;
  onClose: () => void;
  onUpdated: (t: Transaction) => void;
  onDeleted: () => void;
}) {
  const category = categories.find((c) => c.id === txn.categoryId);
  const catById = new Map(categories.map((c) => [c.id, c] as const));
  const partCategories = (
    txn.splits && txn.splits.length > 0
      ? txn.splits
      : [{ categoryId: txn.categoryId }]
  ).map((p) => catById.get(p.categoryId));
  const excludedByCategory =
    partCategories.length > 0 &&
    partCategories.every((c) => c?.group === 'excluded');
  const [name, setName] = useState(txn.customName ?? '');
  const [note, setNote] = useState(txn.note ?? '');
  const [tagInput, setTagInput] = useState('');
  const [knownTags, setKnownTags] = useState<string[]>([]);
  const [save, setSave] = useState<SaveState>('idle');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [ruleMsg, setRuleMsg] = useState('');
  const [splitting, setSplitting] = useState(false);
  const [splitRows, setSplitRows] = useState<
    { categoryId: string; amount: string }[]
  >([]);
  const [splitError, setSplitError] = useState('');

  useEffect(() => {
    setName(txn.customName ?? '');
    setNote(txn.note ?? '');
    setSplitting(false);
    setSplitRows([]);
    setSplitError('');
    setRuleMsg('');
  }, [txn.id, txn.customName, txn.note]);

  useEffect(() => {
    fetchTagRecords()
      .then((r) => {
        const names = new Set<string>(r.usedTags);
        for (const t of r.tags) names.add(t.name);
        setKnownTags([...names].sort());
      })
      .catch(() => {});
  }, []);

  const patch = async (p: TransactionPatch) => {
    setSave('saving');
    try {
      const updated = await updateTransaction(txn.id, p);
      onUpdated(updated);
      setSave('saved');
    } catch {
      setSave('error');
    }
  };

  const display = -txn.amount;
  const inflow = txn.amount < 0;
  const [y, m, d] = txn.date.split('-').map(Number);
  const dateLabel = new Date(Date.UTC(y, m - 1, d)).toLocaleDateString(
    'en-US',
    { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' },
  );

  return (
    <div className="sheet-backdrop" onClick={onClose} role="presentation">
      <div
        className="sheet"
        role="dialog"
        aria-label={`Transaction ${txn.name}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="sheet-head"
          style={{
            background: `color-mix(in srgb, ${category?.color ?? 'var(--muted)'} 18%, var(--surface))`,
          }}
        >
          <div style={{ flex: 1 }}>
            <div className="muted" style={{ fontSize: 14 }}>
              {dateLabel}
              {txn.pending && (
                <span className="txn-pending" style={{ marginLeft: 8 }}>
                  Pending
                </span>
              )}
            </div>
            <div style={{ fontSize: 20, fontWeight: 600 }}>{txn.name}</div>
            <div
              style={{
                fontSize: 32,
                fontWeight: 700,
                color: inflow ? 'var(--good)' : 'var(--text)',
              }}
            >
              {inflow ? '+' : ''}
              {formatMoney(Math.abs(display), { cents: true })}
            </div>
            {txn.description && txn.description !== txn.name && (
              <div className="muted" style={{ fontSize: 13 }}>
                {txn.description}
              </div>
            )}
          </div>
          <button
            className="icon-btn"
            aria-label="Close"
            onClick={onClose}
          >
            <X size={22} />
          </button>
        </div>

        <div className="sheet-body">
          <div className="field">
            <label htmlFor="txn-rename">Rename</label>
            <input
              id="txn-rename"
              type="text"
              value={name}
              placeholder={txn.name}
              onChange={(e) => setName(e.target.value)}
              onBlur={() => {
                if (name !== (txn.customName ?? '')) {
                  patch({ name });
                }
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
              }}
            />
          </div>

          <div className="field">
            <label htmlFor="txn-date">Date</label>
            <input
              id="txn-date"
              type="date"
              value={txn.date}
              onChange={(e) => {
                const v = e.target.value;
                if (/^\d{4}-\d{2}-\d{2}$/.test(v) && v !== txn.date) {
                  patch({ date: v });
                }
              }}
            />
          </div>

          <div className="field">
            <label htmlFor="txn-category">Category</label>
            <CategoryPicker
              id="txn-category"
              categories={categories}
              value={txn.categoryId}
              onChange={(id) => patch({ categoryId: id })}
            />
          </div>

          <div className="field">
            <label>Ignore</label>
            {excludedByCategory ? (
              <>
                <div
                  className="segmented"
                  role="radiogroup"
                  aria-label="Ignore"
                >
                  {EXCLUDED_IGNORE_OPTIONS.map((o) => {
                    const active =
                      o.value === 'everything'
                        ? (txn.ignore ?? 'none') === 'everything'
                        : (txn.ignore ?? 'none') !== 'everything';
                    return (
                      <button
                        key={o.value}
                        role="radio"
                        aria-checked={active}
                        className={active ? 'active' : ''}
                        onClick={() => {
                          const next =
                            o.value === 'everything'
                              ? 'everything'
                              : 'none';
                          if ((txn.ignore ?? 'none') !== next) {
                            patch({ ignore: next });
                          }
                        }}
                      >
                        {o.label}
                      </button>
                    );
                  })}
                </div>
                <p
                  className="muted"
                  style={{ margin: '6px 0 0', fontSize: 13 }}
                >
                  Excluded category — never counts as spending or budgets.
                </p>
              </>
            ) : (
              <div
                className="segmented"
                role="radiogroup"
                aria-label="Ignore"
              >
                {IGNORE_OPTIONS.map((o) => (
                  <button
                    key={o.value}
                    role="radio"
                    aria-checked={(txn.ignore ?? 'none') === o.value}
                    className={(txn.ignore ?? 'none') === o.value ? 'active' : ''}
                    onClick={() => patch({ ignore: o.value })}
                  >
                    {o.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          <label className="switch-row">
            <span>
              Tax deductible
              <span className="muted" style={{ display: 'block', fontSize: 13 }}>
                Still counts as spending
              </span>
            </span>
            <input
              type="checkbox"
              role="switch"
              checked={txn.taxDeductible === true}
              onChange={(e) => patch({ taxDeductible: e.target.checked })}
            />
          </label>

          <div className="field">
            <label htmlFor="txn-note">Note</label>
            <textarea
              id="txn-note"
              rows={2}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              onBlur={() => {
                if (note !== (txn.note ?? '')) patch({ note });
              }}
            />
          </div>

          <div className="field">
            <label>Tags</label>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {(txn.tags ?? []).map((t) => (
                <span
                  key={t}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4,
                    background: 'var(--bg)',
                    border: '1px solid var(--line)',
                    borderRadius: 999,
                    padding: '4px 10px',
                    fontSize: 14,
                  }}
                >
                  {t}
                  <button
                    aria-label={`Remove tag ${t}`}
                    onClick={() =>
                      patch({
                        tags: (txn.tags ?? []).filter((x) => x !== t),
                      })
                    }
                    style={{ display: 'inline-flex' }}
                  >
                    <X size={12} />
                  </button>
                </span>
              ))}
            </div>
            <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
              <input
                list="txn-tag-suggestions"
                value={tagInput}
                onChange={(e) => setTagInput(e.target.value)}
                placeholder="Add a tag"
                aria-label="Add a tag"
                style={{
                  flex: 1,
                  background: 'var(--bg)',
                  border: '1px solid var(--line)',
                  borderRadius: 10,
                  padding: '10px 12px',
                  fontSize: 16,
                  minHeight: 44,
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    const v = tagInput.trim();
                    if (v && !(txn.tags ?? []).includes(v)) {
                      patch({ tags: [...(txn.tags ?? []), v] });
                    }
                    setTagInput('');
                  }
                }}
              />
              <datalist id="txn-tag-suggestions">
                {knownTags.map((t) => (
                  <option key={t} value={t} />
                ))}
              </datalist>
              <button
                className="btn btn-secondary"
                style={{ minHeight: 44, padding: '8px 14px' }}
                onClick={() => {
                  const v = tagInput.trim();
                  if (v && !(txn.tags ?? []).includes(v)) {
                    patch({ tags: [...(txn.tags ?? []), v] });
                  }
                  setTagInput('');
                }}
              >
                Add
              </button>
            </div>
          </div>

          <div className="field">
            <label>Split</label>
            {txn.splits && txn.splits.length > 0 && !splitting ? (
              <div className="card" style={{ background: 'var(--bg)', padding: '8px 14px' }}>
                {txn.splits.map((s: SplitPart, i: number) => {
                  const cat = categories.find((c) => c.id === s.categoryId);
                  return (
                    <div
                      key={i}
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        padding: '6px 0',
                        fontSize: 15,
                      }}
                    >
                      <span>{cat?.name ?? s.categoryId}</span>
                      <span>
                        {formatMoney(s.amount, { cents: true })}
                      </span>
                    </div>
                  );
                })}
                <button
                  className="muted"
                  style={{ fontSize: 13, padding: '4px 0' }}
                  onClick={() => {
                    setSplitting(true);
                    setSplitRows(
                      txn.splits!.map((s) => ({
                        categoryId: s.categoryId,
                        amount: String(Math.abs(s.amount) / 100),
                      })),
                    );
                  }}
                >
                  Edit split
                </button>
              </div>
            ) : splitting ? (
              <SplitEditor
                txn={txn}
                categories={categories}
                rows={splitRows}
                setRows={setSplitRows}
                error={splitError}
                setError={setSplitError}
                onCancel={() => setSplitting(false)}
                onSaved={(updated) => {
                  setSplitting(false);
                  onUpdated(updated);
                }}
              />
            ) : (
              <button
                className="btn btn-secondary"
                style={{ alignSelf: 'flex-start' }}
                onClick={() => {
                  setSplitting(true);
                  setSplitRows([
                    { categoryId: txn.categoryId, amount: '' },
                    { categoryId: 'uncategorized', amount: '' },
                  ]);
                }}
              >
                Split this transaction
              </button>
            )}
          </div>

          <button
            className="btn btn-secondary"
            style={{ alignSelf: 'flex-start' }}
            onClick={async () => {
              setRuleMsg('');
              try {
                await createRuleForMerchant(txn.name, txn.categoryId);
                setRuleMsg(
                  `Rule created: name contains “${txn.name}”. Manage it under More → Categories, tags & rules.`,
                );
              } catch {
                setRuleMsg("Couldn't create the rule");
              }
            }}
          >
            Create rule for this merchant
          </button>
          {ruleMsg && <p className="muted" style={{ margin: 0, fontSize: 13 }}>{ruleMsg}</p>}

          <label className="switch-row">
            <span>Reviewed</span>
            <input
              type="checkbox"
              role="switch"
              checked={txn.reviewed === true}
              onChange={(e) => patch({ reviewed: e.target.checked })}
            />
          </label>

          {reviewMode && txn.reviewed !== true && (
            <button
              className="btn"
              onClick={async () => {
                await patch({ reviewed: true });
                onClose();
              }}
            >
              Looks right
            </button>
          )}

          <div className="sheet-status muted" aria-live="polite">
            {save === 'saving' && 'Saving…'}
            {save === 'saved' && 'Saved'}
            {save === 'error' && (
              <span className="error">Couldn't save — try again</span>
            )}
          </div>

          {(txn.source === 'manual' || txn.source === 'import') && (
            <div style={{ marginTop: 16 }}>
              {confirmDelete ? (
                <span style={{ display: 'inline-flex', gap: 8, alignItems: 'center' }}>
                  <span className="muted" style={{ fontSize: 13 }}>
                    Delete this transaction?
                  </span>
                  <button
                    className="btn"
                    style={{ minHeight: 36, padding: '6px 12px', background: 'var(--warn)', color: 'var(--warn-contrast)' }}
                    onClick={async () => {
                      await deleteTransaction(txn.id);
                      onDeleted();
                      onClose();
                    }}
                  >
                    Delete
                  </button>
                  <button
                    className="btn btn-secondary"
                    style={{ minHeight: 36, padding: '6px 12px' }}
                    onClick={() => setConfirmDelete(false)}
                  >
                    Keep
                  </button>
                </span>
              ) : (
                <button
                  className="btn btn-secondary"
                  style={{ color: 'var(--warn)' }}
                  onClick={() => setConfirmDelete(true)}
                >
                  {txn.source === 'import'
                    ? 'Delete imported transaction'
                    : 'Delete manual transaction'}
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function SplitEditor({
  txn,
  categories,
  rows,
  setRows,
  error,
  setError,
  onCancel,
  onSaved,
}: {
  txn: Transaction;
  categories: Category[];
  rows: { categoryId: string; amount: string }[];
  setRows: (r: { categoryId: string; amount: string }[]) => void;
  error: string;
  setError: (e: string) => void;
  onCancel: () => void;
  onSaved: (t: Transaction) => void;
}) {
  const [saving, setSaving] = useState(false);
  const pickableCategories = categories.filter((c) => c.id !== 'split');
  const sign = txn.amount < 0 ? -1 : 1;
  const target = Math.abs(txn.amount) / 100;
  const total = rows.reduce((t, r) => t + (parseFloat(r.amount) || 0), 0);
  const remaining = target - total;
  const valid =
    rows.length >= 1 &&
    Math.abs(remaining) < 0.005 &&
    rows.every((r) => r.categoryId && parseFloat(r.amount) > 0);

  const save = async () => {
    setSaving(true);
    setError('');
    try {
      const updated = await putSplits(
        txn.id,
        rows.map((r) => ({
          categoryId: r.categoryId,
          amount: sign * Math.round(parseFloat(r.amount) * 100),
        })),
      );
      onSaved(updated);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save split');
      setSaving(false);
    }
  };

  return (
    <div>
      {rows.map((r, i) => (
        <div key={i} style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <CategoryPicker
              categories={pickableCategories}
              value={r.categoryId}
              onChange={(id) =>
                setRows(rows.map((x, j) => (j === i ? { ...x, categoryId: id } : x)))
              }
            />
          </div>
          <input
            inputMode="decimal"
            value={r.amount}
            placeholder="0.00"
            aria-label={`Split ${i + 1} amount`}
            onChange={(e) =>
              setRows(
                rows.map((x, j) =>
                  j === i ? { ...x, amount: e.target.value } : x,
                ),
              )
            }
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
          {rows.length > 1 && (
            <button
              className="icon-btn"
              aria-label="Remove split row"
              onClick={() => setRows(rows.filter((_, j) => j !== i))}
              style={{ width: 44, height: 44 }}
            >
              <X size={16} />
            </button>
          )}
        </div>
      ))}
      <button
        className="muted"
        style={{ fontSize: 14, display: 'inline-flex', alignItems: 'center', gap: 4, padding: '6px 0' }}
        onClick={() =>
          setRows([...rows, { categoryId: 'uncategorized', amount: '' }])
        }
      >
        <Plus size={14} /> Add row
      </button>
      <div
        className="muted"
        style={{
          fontSize: 14,
          marginTop: 8,
          color: Math.abs(remaining) < 0.005 ? 'var(--good)' : 'var(--warn)',
        }}
      >
        {remaining > 0
          ? `$${remaining.toFixed(2)} left to assign`
          : remaining < 0
            ? `$${Math.abs(remaining).toFixed(2)} over`
            : 'Totals match'}
      </div>
      {error && <p className="error">{error}</p>}
      <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
        <button className="btn btn-secondary" onClick={onCancel}>
          Cancel
        </button>
        <button className="btn" onClick={save} disabled={!valid || saving}>
          {saving ? 'Saving…' : 'Save split'}
        </button>
      </div>
    </div>
  );
}
