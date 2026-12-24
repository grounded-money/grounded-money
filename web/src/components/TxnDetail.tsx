import { useEffect, useMemo, useState } from 'react';
import { X } from 'lucide-react';
import { deleteTransaction, updateTransaction } from '../api/transactions';
import { formatMoney } from '../utils/format';
import type {
  Category,
  IgnoreState,
  Transaction,
  TransactionPatch,
} from '../types';

type SaveState = 'idle' | 'saving' | 'saved' | 'error';

const IGNORE_OPTIONS: { value: IgnoreState; label: string }[] = [
  { value: 'none', label: 'No' },
  { value: 'budget', label: 'From budgets' },
  { value: 'everything', label: 'From everything' },
];

export function TxnDetail({
  txn,
  categories,
  onClose,
  onUpdated,
  onDeleted,
}: {
  txn: Transaction;
  categories: Category[];
  onClose: () => void;
  onUpdated: (t: Transaction) => void;
  onDeleted: () => void;
}) {
  const category = categories.find((c) => c.id === txn.categoryId);
  const [name, setName] = useState(txn.customName ?? '');
  const [note, setNote] = useState(txn.note ?? '');
  const [save, setSave] = useState<SaveState>('idle');
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    setName(txn.customName ?? '');
    setNote(txn.note ?? '');
  }, [txn.id, txn.customName, txn.note]);

  const groupedCategories = useMemo(() => {
    const order = ['bills', 'spending', 'income', 'excluded'];
    return order
      .map((g) => ({
        group: g,
        items: categories.filter((c) => c.group === g),
      }))
      .filter((g) => g.items.length > 0);
  }, [categories]);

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
              {inflow ? '+' : '−'}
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
            <label htmlFor="txn-category">Category</label>
            <select
              id="txn-category"
              value={txn.categoryId}
              onChange={(e) => patch({ categoryId: e.target.value })}
            >
              {groupedCategories.map((g) => (
                <optgroup key={g.group} label={g.group}>
                  {g.items.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </div>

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
            <label>Ignore</label>
            <div className="segmented" role="radiogroup" aria-label="Ignore">
              {IGNORE_OPTIONS.map((o) => (
                <button
                  key={o.value}
                  role="radio"
                  aria-checked={(txn.ignore ?? 'none') === o.value}
                  className={
                    (txn.ignore ?? 'none') === o.value ? 'active' : ''
                  }
                  onClick={() => patch({ ignore: o.value })}
                >
                  {o.label}
                </button>
              ))}
            </div>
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

          <label className="switch-row">
            <span>Reviewed</span>
            <input
              type="checkbox"
              role="switch"
              checked={txn.reviewed === true}
              onChange={(e) => patch({ reviewed: e.target.checked })}
            />
          </label>

          <div className="sheet-status muted" aria-live="polite">
            {save === 'saving' && 'Saving…'}
            {save === 'saved' && 'Saved'}
            {save === 'error' && (
              <span className="error">Couldn't save — try again</span>
            )}
          </div>

          {txn.source === 'manual' && (
            <div style={{ marginTop: 16 }}>
              {confirmDelete ? (
                <span style={{ display: 'inline-flex', gap: 8, alignItems: 'center' }}>
                  <span className="muted" style={{ fontSize: 13 }}>
                    Delete this transaction?
                  </span>
                  <button
                    className="btn"
                    style={{ minHeight: 36, padding: '6px 12px', background: 'var(--warn)', color: '#1a1206' }}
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
                  Delete manual transaction
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
