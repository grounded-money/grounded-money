import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Pencil,
  Plus,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import {
  applyRule,
  createCategory,
  createRule,
  createTag,
  deleteCategory,
  deleteRule,
  deleteTag,
  getRules,
  getTags,
  previewRule,
  updateCategory,
  updateRule,
} from '../api/organize';
import { getCategories } from '../api/transactions';
import { CategoryIcon, CATEGORY_ICONS, ICON_CHOICES } from '../components/CategoryIcon';
import { CategoryPicker } from '../components/CategoryPicker';
import type { Category, Rule, RuleActions, TagRecord } from '../types';

type Tab = 'categories' | 'tags' | 'rules';

const GROUP_LABELS: Record<Category['group'], string> = {
  bills: 'Bills',
  spending: 'Spending',
  income: 'Income',
  excluded: 'Excluded',
};

const COLORS = [
  '#5CC8B2',
  '#F0B54D',
  '#F28B82',
  '#93D177',
  '#8FA8FF',
  '#C9A7F5',
  '#F5C26B',
  '#A3B5AD',
  '#4A6B86',
];

export function Organize({ onBack }: { onBack: () => void }) {
  const [tab, setTab] = useState<Tab>('categories');
  return (
    <section aria-label="Categories, tags and rules">
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
        <button className="icon-btn" aria-label="Back" onClick={onBack}>
          <ArrowLeft size={22} />
        </button>
        <h2 style={{ margin: 0, fontSize: 18, flex: 1 }}>
          Categories, tags &amp; rules
        </h2>
      </div>
      <div className="segmented" style={{ marginBottom: 12 }} role="tablist">
        {(['categories', 'tags', 'rules'] as Tab[]).map((t) => (
          <button
            key={t}
            role="tab"
            aria-selected={tab === t}
            className={tab === t ? 'active' : ''}
            onClick={() => setTab(t)}
            style={{ textTransform: 'capitalize' }}
          >
            {t}
          </button>
        ))}
      </div>
      {tab === 'categories' && <CategoriesTab />}
      {tab === 'tags' && <TagsTab />}
      {tab === 'rules' && <RulesTab />}
    </section>
  );
}

// ---------------- Categories ----------------

function CategoriesTab() {
  const [categories, setCategories] = useState<Category[]>([]);
  const [error, setError] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Category | null>(null);
  const [deleting, setDeleting] = useState<Category | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await getCategories();
      setCategories(res.categories);
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : "Can't reach your data.");
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const custom = categories.filter((c) => c.custom);
  const seeds = categories.filter((c) => !c.custom);

  return (
    <div>
      {error && <p className="error">{error}</p>}
      <div className="card" style={{ padding: '4px 16px', marginBottom: 12 }}>
        {custom.map((c) => (
          <CategoryRow
            key={c.id}
            category={c}
            onEdit={() => {
              setEditing(c);
              setFormOpen(true);
            }}
            onDelete={() => setDeleting(c)}
          />
        ))}
        {seeds.map((c) => (
          <CategoryRow
            key={c.id}
            category={c}
            seed
            onEdit={() => {
              setEditing(c);
              setFormOpen(true);
            }}
          />
        ))}
      </div>
      <button
        className="btn"
        style={{ width: '100%' }}
        onClick={() => {
          setEditing(null);
          setFormOpen(true);
        }}
      >
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <Plus size={16} /> New category
        </span>
      </button>

      {formOpen && (
        <CategoryForm
          category={editing}
          categories={categories}
          onClose={() => setFormOpen(false)}
          onSaved={() => {
            setFormOpen(false);
            load();
          }}
        />
      )}
      {deleting && (
        <DeleteCategorySheet
          category={deleting}
          categories={categories.filter((c) => c.id !== deleting.id)}
          onClose={() => setDeleting(null)}
          onDeleted={() => {
            setDeleting(null);
            load();
          }}
        />
      )}
    </div>
  );
}

function CategoryRow({
  category,
  seed,
  onEdit,
  onDelete,
}: {
  category: Category;
  seed?: boolean;
  onEdit: () => void;
  onDelete?: () => void;
}) {
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        padding: '8px 0',
        borderBottom: '1px solid var(--line)',
        minHeight: 52,
        opacity: category.hidden ? 0.5 : 1,
      }}
    >
      <CategoryIcon icon={category.icon} color={category.color} size={36} />
      <span style={{ flex: 1, minWidth: 0 }}>
        <span style={{ display: 'block', fontSize: 15 }}>{category.name}</span>
        <span className="muted" style={{ fontSize: 12 }}>
          {GROUP_LABELS[category.group]}
          {category.custom ? ' · Custom' : ''}
          {category.hidden ? ' · Hidden' : ''}
        </span>
      </span>
      <button
        className="icon-btn"
        aria-label={`Edit ${category.name}`}
        onClick={onEdit}
        style={{ width: 40, height: 40 }}
      >
        <Pencil size={16} />
      </button>
      {onDelete && (
        <button
          className="icon-btn"
          aria-label={`Delete ${category.name}`}
          onClick={onDelete}
          style={{ width: 40, height: 40, color: 'var(--warn)' }}
        >
          <Trash2 size={16} />
        </button>
      )}
      {seed && !category.hidden && null}
    </div>
  );
}

function Sheet({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="sheet-backdrop" onClick={onClose} role="presentation">
      <div
        className="sheet"
        role="dialog"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sheet-head" style={{ background: 'var(--surface)' }}>
          <div style={{ fontSize: 18, fontWeight: 600, flex: 1 }}>{title}</div>
          <button className="icon-btn" aria-label="Close" onClick={onClose}>
            <X size={22} />
          </button>
        </div>
        <div className="sheet-body">{children}</div>
      </div>
    </div>
  );
}

function CategoryForm({
  category,
  onClose,
  onSaved,
}: {
  category: Category | null;
  categories?: Category[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const isNew = !category;
  const isSeed = category && !category.custom;
  const [name, setName] = useState(category?.name ?? '');
  const [group, setGroup] = useState<Category['group']>(
    category?.group ?? 'spending',
  );
  const [icon, setIcon] = useState(category?.icon ?? 'tag');
  const [color, setColor] = useState(category?.color ?? COLORS[0]);
  const [hidden, setHidden] = useState(category?.hidden === true);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const save = async () => {
    if (!name.trim()) return setError('Name is required');
    setSaving(true);
    setError('');
    try {
      if (isNew) {
        await createCategory({ name: name.trim(), group, icon, color });
      } else if (category) {
        await updateCategory(category.id, {
          name: name.trim(),
          hidden,
          ...(isSeed ? {} : { icon, color, group }),
        });
      }
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save');
      setSaving(false);
    }
  };

  return (
    <Sheet title={isNew ? 'New category' : `Edit ${category?.name}`} onClose={onClose}>
      <div className="field">
        <label htmlFor="cf-name">Name</label>
        <input
          id="cf-name"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </div>
      {!isSeed && (
        <div className="field">
          <label htmlFor="cf-group">Group</label>
          <select
            id="cf-group"
            value={group}
            onChange={(e) => setGroup(e.target.value as Category['group'])}
          >
            {Object.entries(GROUP_LABELS).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </div>
      )}
      {!isSeed && (
        <>
          <div className="field">
            <label>Icon</label>
            <div className="icon-grid">
              {ICON_CHOICES.map((key) => {
                const Icon = CATEGORY_ICONS[key];
                return (
                  <button
                    key={key}
                    type="button"
                    aria-label={key}
                    aria-pressed={icon === key}
                    className={`icon-choice${icon === key ? ' active' : ''}`}
                    onClick={() => setIcon(key)}
                  >
                    <Icon size={20} />
                  </button>
                );
              })}
            </div>
          </div>
          <div className="field">
            <label>Color</label>
            <div className="icon-grid">
              {COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  aria-label={`Color ${c}`}
                  aria-pressed={color === c}
                  className={`color-choice${color === c ? ' active' : ''}`}
                  style={{ background: c }}
                  onClick={() => setColor(c)}
                />
              ))}
            </div>
          </div>
        </>
      )}
      {!isNew && (
        <label className="switch-row">
          <span>Hidden from pickers</span>
          <input
            type="checkbox"
            role="switch"
            checked={hidden}
            onChange={(e) => setHidden(e.target.checked)}
          />
        </label>
      )}
      {error && <p className="error">{error}</p>}
      <button className="btn" onClick={save} disabled={saving}>
        {saving ? 'Saving…' : isNew ? 'Create category' : 'Save'}
      </button>
    </Sheet>
  );
}

function DeleteCategorySheet({
  category,
  categories,
  onClose,
  onDeleted,
}: {
  category: Category;
  categories: Category[];
  onClose: () => void;
  onDeleted: () => void;
}) {
  const [reassignTo, setReassignTo] = useState('uncategorized');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  return (
    <Sheet title={`Delete ${category.name}`} onClose={onClose}>
      <p className="muted" style={{ marginTop: 0 }}>
        Its transactions will be moved to another category.
      </p>
      <div className="field">
        <label htmlFor="dc-reassign">Move transactions to</label>
        <CategoryPicker
          id="dc-reassign"
          categories={categories}
          value={reassignTo}
          onChange={setReassignTo}
        />
      </div>
      {error && <p className="error">{error}</p>}
      <div style={{ display: 'flex', gap: 8 }}>
        <button className="btn btn-secondary" onClick={onClose}>
          Cancel
        </button>
        <button
          className="btn"
          style={{ background: 'var(--warn)', color: '#1a1206' }}
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            setError('');
            try {
              await deleteCategory(category.id, reassignTo);
              onDeleted();
            } catch (e) {
              setError(e instanceof Error ? e.message : 'Delete failed');
              setBusy(false);
            }
          }}
        >
          {busy ? 'Deleting…' : 'Delete category'}
        </button>
      </div>
    </Sheet>
  );
}

// ---------------- Tags ----------------

function TagsTab() {
  const [tags, setTags] = useState<TagRecord[]>([]);
  const [usedTags, setUsedTags] = useState<string[]>([]);
  const [newTag, setNewTag] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await getTags();
      setTags(res.tags);
      setUsedTags(res.usedTags);
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : "Can't reach your data.");
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const allNames = useMemo(() => {
    const s = new Set<string>(usedTags);
    for (const t of tags) s.add(t.name);
    return [...s].sort();
  }, [tags, usedTags]);

  return (
    <div>
      {error && <p className="error">{error}</p>}
      <div className="card" style={{ padding: '4px 16px', marginBottom: 12 }}>
        {allNames.length === 0 && (
          <p className="muted" style={{ padding: '12px 0', margin: 0 }}>
            No tags yet. Add one below, then tag transactions from their detail
            sheet.
          </p>
        )}
        {allNames.map((name) => {
          const rec = tags.find((t) => t.name === name);
          return (
            <div
              key={name}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 10,
                padding: '10px 0',
                borderBottom: '1px solid var(--line)',
                minHeight: 44,
              }}
            >
              <span
                style={{
                  background: 'var(--bg)',
                  border: '1px solid var(--line)',
                  borderRadius: 999,
                  padding: '4px 12px',
                  fontSize: 14,
                }}
              >
                {name}
              </span>
              <span style={{ flex: 1 }} />
              {rec && (
                <button
                  className="icon-btn"
                  aria-label={`Delete tag ${name}`}
                  onClick={async () => {
                    await deleteTag(rec.id);
                    load();
                  }}
                  style={{ width: 40, height: 40, color: 'var(--warn)' }}
                >
                  <Trash2 size={16} />
                </button>
              )}
            </div>
          );
        })}
      </div>
      <div style={{ display: 'flex', gap: 8 }}>
        <input
          value={newTag}
          onChange={(e) => setNewTag(e.target.value)}
          placeholder="New tag name"
          aria-label="New tag name"
          style={{
            flex: 1,
            background: 'var(--bg)',
            border: '1px solid var(--line)',
            borderRadius: 10,
            padding: '12px',
            fontSize: 16,
            minHeight: 44,
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && newTag.trim()) {
              createTag(newTag.trim()).then(() => {
                setNewTag('');
                load();
              });
            }
          }}
        />
        <button
          className="btn"
          disabled={!newTag.trim()}
          onClick={async () => {
            await createTag(newTag.trim());
            setNewTag('');
            load();
          }}
        >
          Add
        </button>
      </div>
    </div>
  );
}

// ---------------- Rules ----------------

function RulesTab() {
  const [rules, setRules] = useState<Rule[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [error, setError] = useState('');
  const [formOpen, setFormOpen] = useState(false);

  const load = useCallback(async () => {
    try {
      const [r, c] = await Promise.all([getRules(), getCategories()]);
      setRules(r.rules);
      setCategories(c.categories.filter((x) => !x.hidden));
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : "Can't reach your data.");
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const categoryName = (id?: string) =>
    categories.find((c) => c.id === id)?.name ?? id ?? '';

  return (
    <div>
      {error && <p className="error">{error}</p>}
      <div className="card" style={{ padding: '4px 16px', marginBottom: 12 }}>
        {rules.length === 0 && (
          <p className="muted" style={{ padding: '12px 0', margin: 0 }}>
            No rules yet. Rules recategorize, rename, tag or ignore matching
            transactions automatically.
          </p>
        )}
        {rules.map((r) => (
          <RuleRow
            key={r.id}
            rule={r}
            categoryName={categoryName}
            onChanged={load}
          />
        ))}
      </div>
      <button
        className="btn"
        style={{ width: '100%' }}
        onClick={() => setFormOpen(true)}
      >
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <Plus size={16} /> New rule
        </span>
      </button>
      {formOpen && (
        <RuleForm
          categories={categories}
          onClose={() => setFormOpen(false)}
          onSaved={() => {
            setFormOpen(false);
            load();
          }}
        />
      )}
    </div>
  );
}

function RuleRow({
  rule,
  categoryName,
  onChanged,
}: {
  rule: Rule;
  categoryName: (id?: string) => string;
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const actions = rule.actions ?? {};
  const chips: string[] = [];
  if (actions.categoryId) chips.push(`Category: ${categoryName(actions.categoryId)}`);
  if (actions.customName) chips.push(`Rename: ${actions.customName}`);
  for (const t of actions.addTags ?? []) chips.push(`Tag: ${t}`);
  if (actions.ignore && actions.ignore !== 'none') {
    chips.push(`Ignore: ${actions.ignore}`);
  }

  return (
    <div style={{ padding: '12px 0', borderBottom: '1px solid var(--line)' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <Zap size={16} style={{ color: 'var(--accent)', flexShrink: 0 }} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 15 }}>
            Name <span style={{ color: 'var(--accent)' }}> {rule.match === 'exact' ? 'exactly matches' : 'contains'} </span> “{rule.text}”
          </div>
          <div className="muted" style={{ fontSize: 13 }}>
            {rule.matchCount ?? '…'} matching{rule.enabled ? '' : ' · paused'}
          </div>
        </div>
        <label
          className="switch-row"
          style={{ minHeight: 44, width: 48, margin: 0 }}
        >
          <input
            type="checkbox"
            role="switch"
            aria-label="Rule enabled"
            checked={rule.enabled}
            onChange={async (e) => {
              await updateRule(rule.id, { enabled: e.target.checked });
              onChanged();
            }}
          />
        </label>
        <button
          className="icon-btn"
          aria-label="Delete rule"
          onClick={async () => {
            await deleteRule(rule.id);
            onChanged();
          }}
          style={{ width: 40, height: 40, color: 'var(--warn)' }}
        >
          <Trash2 size={16} />
        </button>
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
        {chips.map((c) => (
          <span
            key={c}
            style={{
              background: 'var(--bg)',
              border: '1px solid var(--line)',
              borderRadius: 999,
              padding: '3px 10px',
              fontSize: 13,
            }}
          >
            {c}
          </span>
        ))}
      </div>
      <div style={{ display: 'flex', gap: 8, marginTop: 8, alignItems: 'center' }}>
        <button
          className="btn btn-secondary"
          style={{ minHeight: 36, padding: '6px 12px', fontSize: 13 }}
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            setMsg('');
            try {
              const res = await applyRule(rule.id);
              setMsg(`Updated ${res.updated} of ${res.matched} matching`);
              onChanged();
            } catch {
              setMsg('Apply failed');
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? 'Applying…' : 'Apply to past transactions'}
        </button>
        {msg && <span className="muted" style={{ fontSize: 13 }}>{msg}</span>}
      </div>
    </div>
  );
}

function RuleForm({
  categories,
  onClose,
  onSaved,
}: {
  categories: Category[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [match, setMatch] = useState<'contains' | 'exact'>('contains');
  const [text, setText] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [rename, setRename] = useState('');
  const [tag, setTag] = useState('');
  const [ignore, setIgnore] = useState('');
  const [applyPast, setApplyPast] = useState(false);
  const [preview, setPreview] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const debounce = useRef<ReturnType<typeof setTimeout>>();

  useEffect(() => {
    clearTimeout(debounce.current);
    if (!text.trim()) {
      setPreview(null);
      return;
    }
    debounce.current = setTimeout(() => {
      previewRule(match, text.trim())
        .then((r) => setPreview(r.count))
        .catch(() => setPreview(null));
    }, 300);
    return () => clearTimeout(debounce.current);
  }, [match, text]);

  const hasAction =
    !!categoryId || !!rename.trim() || !!tag.trim() || !!ignore;

  const save = async () => {
    if (!text.trim()) return setError('Rule text is required');
    if (!hasAction) return setError('Add at least one action');
    const actions: RuleActions = {};
    if (categoryId) actions.categoryId = categoryId;
    if (rename.trim()) actions.customName = rename.trim();
    if (tag.trim()) actions.addTags = [tag.trim()];
    if (ignore) actions.ignore = ignore as RuleActions['ignore'];
    setSaving(true);
    setError('');
    try {
      await createRule({
        match,
        text: text.trim(),
        actions,
        applyToPast: applyPast,
      });
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save rule');
      setSaving(false);
    }
  };

  return (
    <Sheet title="New rule" onClose={onClose}>
      <div className="field">
        <label htmlFor="rf-match">When the name</label>
        <select
          id="rf-match"
          value={match}
          onChange={(e) => setMatch(e.target.value as 'contains' | 'exact')}
        >
          <option value="contains">contains</option>
          <option value="exact">exactly matches</option>
        </select>
      </div>
      <div className="field">
        <label htmlFor="rf-text">Text</label>
        <input
          id="rf-text"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="STARBUCKS"
        />
        {preview !== null && text.trim() && (
          <span className="muted" style={{ fontSize: 13 }}>
            Matches {preview} transaction{preview === 1 ? '' : 's'}
          </span>
        )}
      </div>
      <div className="field">
        <label htmlFor="rf-category">Set category (optional)</label>
        <CategoryPicker
          id="rf-category"
          categories={categories}
          value={categoryId}
          onChange={setCategoryId}
        />
        {categoryId && (
          <button
            className="muted"
            style={{ fontSize: 13, alignSelf: 'flex-start' }}
            onClick={() => setCategoryId('')}
          >
            Clear category
          </button>
        )}
      </div>
      <div className="field">
        <label htmlFor="rf-rename">Rename to (optional)</label>
        <input
          id="rf-rename"
          value={rename}
          onChange={(e) => setRename(e.target.value)}
        />
      </div>
      <div className="field">
        <label htmlFor="rf-tag">Add tag (optional)</label>
        <input
          id="rf-tag"
          value={tag}
          onChange={(e) => setTag(e.target.value)}
        />
      </div>
      <div className="field">
        <label htmlFor="rf-ignore">Ignore (optional)</label>
        <select
          id="rf-ignore"
          value={ignore}
          onChange={(e) => setIgnore(e.target.value)}
        >
          <option value="">Don't ignore</option>
          <option value="budget">From budgets</option>
          <option value="everything">From everything</option>
        </select>
      </div>
      <label className="switch-row">
        <span>
          Also apply to past transactions
          {preview !== null && text.trim() && (
            <span className="muted" style={{ display: 'block', fontSize: 13 }}>
              {preview} matching
            </span>
          )}
        </span>
        <input
          type="checkbox"
          role="switch"
          checked={applyPast}
          onChange={(e) => setApplyPast(e.target.checked)}
        />
      </label>
      {error && <p className="error">{error}</p>}
      <button
        className="btn"
        onClick={save}
        disabled={saving || !text.trim() || !hasAction}
      >
        {saving ? 'Saving…' : 'Create rule'}
      </button>
    </Sheet>
  );
}
