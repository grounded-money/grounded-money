import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, Pencil, Plus, Unplug } from 'lucide-react';
import {
  getItems,
  renameAccount as apiRenameAccount,
  unlinkItem as apiUnlink,
} from '../api/plaid';
import { Sheet } from '../components/Sheet';
import {
  PlaidLinkHost,
  usePlaidLinkFlow,
} from '../plaid/usePlaidLinkFlow';
import { formatMoney, timeAgo } from '../utils/format';
import type { Account, BankItem } from '../types';

export function LinkedAccounts({ onBack }: { onBack: () => void }) {
  const [items, setItems] = useState<BankItem[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [confirmUnlink, setConfirmUnlink] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<Account | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await getItems();
      setItems(res.items);
      setAccounts(res.accounts);
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : "Can't reach your data.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const link = usePlaidLinkFlow(() => load());

  const doUnlink = async (itemId: string) => {
    setConfirmUnlink(null);
    try {
      await apiUnlink(itemId);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unlink failed');
    }
  };

  const accountsFor = (itemId: string) =>
    accounts.filter((a) => a.itemId === itemId);

  return (
    <section aria-label="Linked accounts">
      {link.session && (
        <PlaidLinkHost
          session={link.session}
          onDone={() => {
            link.close();
            load();
          }}
        />
      )}
      {link.error && <p className="error">{link.error}</p>}
      {error && <p className="error">{error}</p>}

      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
        <button className="icon-btn" aria-label="Back" onClick={onBack}>
          <ArrowLeft size={22} />
        </button>
        <h2 style={{ margin: 0, fontSize: 18 }}>Linked accounts</h2>
      </div>

      {loading && <p className="muted">Loading…</p>}

      {!loading && items.length === 0 && (
        <div className="card">
          <p className="muted" style={{ marginTop: 0 }}>
            No banks linked yet.
          </p>
          <button className="btn" onClick={() => link.start('create')}>
            Link a bank
          </button>
        </div>
      )}

      {items.map((item) => {
        const accts = accountsFor(item.SK);
        const broken = item.status !== 'ok';
        return (
          <div className="card" key={item.SK} style={{ marginBottom: 12 }}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                marginBottom: 8,
              }}
            >
              <div>
                <div style={{ fontWeight: 600 }}>{item.institution}</div>
                <div className="muted" style={{ fontSize: 13 }}>
                  Last synced {timeAgo(item.lastSync)}
                </div>
              </div>
              {broken && (
                <button className="btn btn-secondary" style={{ minHeight: 36, padding: '6px 12px' }} onClick={() => link.start('update', item.SK)}>
                  Reconnect
                </button>
              )}
            </div>

            {accts.map((a) => (
              <div
                key={a.SK}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                  padding: '8px 0',
                  borderTop: '1px solid var(--line)',
                  minHeight: 44,
                }}
              >
                <span style={{ flex: 1, minWidth: 0 }}>
                  <span style={{ display: 'block', fontSize: 15 }}>
                    {a.nickname}
                  </span>
                  <span className="muted" style={{ fontSize: 13 }}>
                    ···{a.mask ?? '----'} | {a.type}
                  </span>
                </span>
                <span style={{ fontWeight: 500 }}>
                  {formatMoney(a.current)}
                </span>
                <button
                  className="icon-btn"
                  aria-label={`Rename ${a.nickname}`}
                  onClick={() => setRenaming(a)}
                >
                  <Pencil size={16} />
                </button>
              </div>
            ))}

            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                borderTop: '1px solid var(--line)',
                paddingTop: 10,
                marginTop: 4,
              }}
            >
              <button
                className="btn btn-secondary"
                style={{ minHeight: 36, padding: '6px 12px' }}
                onClick={() => link.start('update', item.SK)}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <Plus size={15} /> Add account
                </span>
              </button>
              {confirmUnlink === item.SK ? (
                <span style={{ display: 'inline-flex', gap: 8, alignItems: 'center' }}>
                  <span className="muted" style={{ fontSize: 13 }}>
                    Unlink? This does not free a connection slot.
                  </span>
                  <button className="btn" style={{ minHeight: 32, padding: '4px 10px', background: 'var(--warn)', color: '#1a1206' }} onClick={() => doUnlink(item.SK)}>
                    Unlink
                  </button>
                  <button className="btn btn-secondary" style={{ minHeight: 32, padding: '4px 10px' }} onClick={() => setConfirmUnlink(null)}>
                    Keep
                  </button>
                </span>
              ) : (
                <button
                  onClick={() => setConfirmUnlink(item.SK)}
                  style={{ color: 'var(--muted)', fontSize: 13, display: 'inline-flex', alignItems: 'center', gap: 4 }}
                >
                  <Unplug size={14} /> Unlink
                </button>
              )}
            </div>
          </div>
        );
      })}

      {renaming && (
        <RenameAccount
          account={renaming}
          onClose={() => setRenaming(null)}
          onSaved={(nickname) => {
            setAccounts((list) =>
              list.map((a) => (a.SK === renaming.SK ? { ...a, nickname } : a)),
            );
            setRenaming(null);
          }}
        />
      )}
    </section>
  );
}

function RenameAccount({
  account,
  onClose,
  onSaved,
}: {
  account: Account;
  onClose: () => void;
  onSaved: (nickname: string) => void;
}) {
  const [value, setValue] = useState(account.nickname);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const save = async () => {
    setSaving(true);
    setError('');
    try {
      const res = await apiRenameAccount(account.SK, value);
      onSaved(res.nickname);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not rename');
      setSaving(false);
    }
  };

  return (
    <Sheet title="Rename account" onClose={onClose}>
      <p className="muted" style={{ fontSize: 13, marginTop: 0 }}>
        ···{account.mask ?? '----'} · {account.type}
      </p>
      <div className="field">
        <label htmlFor="acct-name">Display name</label>
        <input
          id="acct-name"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          maxLength={60}
          autoFocus
        />
      </div>
      <p className="muted" style={{ fontSize: 12 }}>
        Clear the field to restore the bank's name.
      </p>
      {error && <p className="error">{error}</p>}
      <button className="btn" onClick={save} disabled={saving}>
        {saving ? 'Saving…' : 'Save'}
      </button>
    </Sheet>
  );
}
