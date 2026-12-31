import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import type { Category } from '../types';

const GROUP_ORDER = ['bills', 'spending', 'income', 'excluded'];
const GROUP_LABELS: Record<string, string> = {
  bills: 'Bills',
  spending: 'Spending',
  income: 'Income',
  excluded: 'Excluded',
};

export function CategoryPicker({
  categories,
  value,
  onChange,
  id,
}: {
  categories: Category[];
  value: string;
  onChange: (id: string) => void;
  id?: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const current = categories.find((c) => c.id === value);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const grouped = useMemo(
    () =>
      GROUP_ORDER.map((g) => ({
        group: g,
        items: categories
          .filter((c) => c.group === g && !c.hidden)
          .sort((a, b) => a.name.localeCompare(b.name)),
      })).filter((g) => g.items.length > 0),
    [categories],
  );

  return (
    <div className="cat-picker" ref={ref}>
      <button
        type="button"
        id={id}
        className="cat-picker-btn"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <span>{current?.name ?? 'Select a category'}</span>
        <ChevronDown
          size={16}
          style={{
            transform: open ? 'rotate(180deg)' : 'none',
            transition: 'transform 0.15s',
            color: 'var(--muted)',
          }}
        />
      </button>
      {open && (
        <div className="cat-picker-list" role="listbox" aria-label="Categories">
          {grouped.map((g) => (
            <div key={g.group} className="cat-picker-group">
              <div className="cat-picker-group-label">
                {GROUP_LABELS[g.group] ?? g.group}
              </div>
              {g.items.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  role="option"
                  aria-selected={c.id === value}
                  className="cat-picker-item"
                  onClick={() => {
                    onChange(c.id);
                    setOpen(false);
                  }}
                >
                  <span style={{ flex: 1, textAlign: 'left' }}>{c.name}</span>
                  {c.id === value && (
                    <Check size={16} style={{ color: 'var(--accent)' }} />
                  )}
                </button>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
