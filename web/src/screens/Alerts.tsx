import { useCallback, useEffect, useState } from 'react';
import { ChevronLeft } from 'lucide-react';
import {
  getSettings,
  updateSettings,
  type SettingsResponse,
} from '../api/recurring';
import { triggerDigest } from '../api/notifications';
import { getCategories } from '../api/transactions';
import { updateCategory } from '../api/organize';
import { CategoryIcon } from '../components/CategoryIcon';
import { ErrorState, Loading } from '../components/States';
import type { Category } from '../types';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function hourLabel(h: number) {
  const ampm = h < 12 ? 'AM' : 'PM';
  const hr = h % 12 === 0 ? 12 : h % 12;
  return `${hr} ${ampm}`;
}

export function Alerts({ onBack }: { onBack?: () => void }) {
  const [settings, setSettings] = useState<SettingsResponse | null>(null);
  const [threshold, setThreshold] = useState('');
  const [cats, setCats] = useState<Category[]>([]);
  const [priceChanges, setPriceChanges] = useState(true);
  const [weeklyEnabled, setWeeklyEnabled] = useState(true);
  const [day, setDay] = useState(0);
  const [hour, setHour] = useState(18);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [digestMsg, setDigestMsg] = useState('');
  const [digestBusy, setDigestBusy] = useState(false);
  const [showHidden, setShowHidden] = useState(false);

  useEffect(() => {
    getSettings()
      .then((s) => {
        setSettings(s);
        setThreshold(
          s.budgetWarningThreshold != null
            ? String(s.budgetWarningThreshold)
            : '',
        );
        setPriceChanges(s.priceChangeAlerts);
        setWeeklyEnabled(s.weeklySummaryEnabled);
        setDay(s.weeklySummaryDay);
        setHour(s.weeklySummaryHour);
      })
      .catch((e) =>
        setError(e instanceof Error ? e.message : "Can't load settings"),
      );
    getCategories()
      .then((r) => setCats(r.categories))
      .catch(() => {});
  }, []);

  const parsePct = (v: string) => {
    if (v.trim() === '') return null;
    const n = Number(v);
    return Number.isFinite(n) && n > 0 && n <= 1000 ? Math.round(n) : null;
  };

  const save = useCallback(async () => {
    const t = parsePct(threshold);
    if (threshold.trim() !== '' && t === null) {
      setError('Threshold must be between 1 and 1000');
      return;
    }
    setSaving(true);
    setError('');
    setSaved(false);
    try {
      const res = await updateSettings({
        budgetWarningThreshold: threshold.trim() === '' ? null : t,
        priceChangeAlerts: priceChanges,
        weeklySummaryEnabled: weeklyEnabled,
        weeklySummaryDay: day,
        weeklySummaryHour: hour,
      });
      setSettings(res);
      setSaved(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save');
    } finally {
      setSaving(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [threshold, priceChanges, weeklyEnabled, day, hour]);

  const toggleCategoryAlerts = async (c: Category) => {
    const muted = c.alertsMuted === true;
    setCats((list) =>
      list.map((x) => (x.id === c.id ? { ...x, alertsMuted: !muted } : x)),
    );
    try {
      await updateCategory(c.id, { alertsMuted: !muted });
    } catch {
      setCats((list) =>
        list.map((x) => (x.id === c.id ? { ...x, alertsMuted: muted } : x)),
      );
      setError("Couldn't update alerts");
    }
  };

  // Only bills/spending categories can have budget alerts; funds and
  // income/excluded groups never appear in budget rows.
  const alertableCats = cats
    .filter(
      (c) =>
        (c.group === 'bills' || c.group === 'spending') &&
        !c.fund &&
        (showHidden || !c.hidden),
    )
    .sort((a, b) => a.name.localeCompare(b.name));
  const hasHidden = cats.some(
    (c) =>
      (c.group === 'bills' || c.group === 'spending') &&
      !c.fund &&
      c.hidden,
  );

  const sendDigest = async () => {
    setDigestBusy(true);
    setDigestMsg('');
    try {
      const res = await triggerDigest();
      setDigestMsg(
        res.sent > 0
          ? 'Summary sent — check Notifications and Slack.'
          : 'Nothing sent.',
      );
    } catch (e) {
      setDigestMsg(e instanceof Error ? e.message : 'Failed');
    } finally {
      setDigestBusy(false);
    }
  };

  return (
    <section aria-label="Alerts">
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
        <h2 style={{ margin: 0, fontSize: 18, flex: 1 }}>Alerts</h2>
      </div>

      {!settings && !error && <Loading />}
      {error && <ErrorState message={error} />}
      {saved && <p className="muted">Saved.</p>}

      {settings && (
        <div className="card" style={{ marginBottom: 12 }}>
          <h3 style={{ margin: '0 0 4px', fontSize: 16 }}>Budget warnings</h3>
          <p className="muted" style={{ fontSize: 13, margin: '0 0 12px' }}>
            Get notified when a budget gets close to its limit. Every category
            alerts once it goes over 100% — use the checkboxes below to
            choose which categories also warn early. Leave empty to turn off
            early warnings.
          </p>
          <div className="field" style={{ maxWidth: 140 }}>
            <label htmlFor="alert-threshold">Warn at %</label>
            <input
              id="alert-threshold"
              inputMode="numeric"
              value={threshold}
              onChange={(e) => setThreshold(e.target.value.replace(/[^0-9]/g, ''))}
              placeholder="90"
            />
          </div>
        </div>
      )}

      {settings && alertableCats.length > 0 && (
        <div className="card" style={{ padding: '4px 16px', marginBottom: 12 }}>
          <h3 style={{ margin: '10px 0 4px', fontSize: 15 }}>Category alerts</h3>
          <p className="muted" style={{ fontSize: 13, margin: '0 0 4px' }}>
            Uncheck a category to skip its "warn at" alert. Over-budget alerts
            always send.
          </p>
          {hasHidden && (
            <label
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 10,
                padding: '8px 0',
                borderBottom: '1px solid var(--line)',
                minHeight: 44,
                cursor: 'pointer',
              }}
            >
              <span style={{ flex: 1, minWidth: 0, fontSize: 15 }}>
                Show hidden categories
              </span>
              <input
                type="checkbox"
                checked={showHidden}
                onChange={(e) => setShowHidden(e.target.checked)}
                aria-label="Show hidden categories"
                style={{ width: 20, height: 20, flexShrink: 0 }}
              />
            </label>
          )}
          {alertableCats.map((c) => (
            <label
              key={c.id}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 10,
                padding: '8px 0',
                borderBottom: '1px solid var(--line)',
                minHeight: 44,
                opacity: c.hidden ? 0.5 : 1,
                cursor: 'pointer',
              }}
            >
              <CategoryIcon icon={c.icon} color={c.color} size={30} />
              <span style={{ flex: 1, minWidth: 0, fontSize: 15 }}>
                {c.name}
              </span>
              <input
                type="checkbox"
                checked={c.alertsMuted !== true}
                onChange={() => toggleCategoryAlerts(c)}
                aria-label={`Budget alerts for ${c.name}`}
                style={{ width: 20, height: 20, flexShrink: 0 }}
              />
            </label>
          ))}
        </div>
      )}

      {settings && (
        <div className="card" style={{ marginBottom: 12 }}>
          <label className="switch-row">
            <span>
              <span style={{ display: 'block', fontWeight: 600 }}>
                Price changes
              </span>
              <span className="muted" style={{ fontSize: 13 }}>
                Alert when a recurring charge goes up
              </span>
            </span>
            <input
              type="checkbox"
              role="switch"
              checked={priceChanges}
              onChange={(e) => setPriceChanges(e.target.checked)}
            />
          </label>
        </div>
      )}

      {settings && (
        <div className="card" style={{ marginBottom: 12 }}>
          <label className="switch-row" style={{ marginBottom: 12 }}>
            <span>
              <span style={{ display: 'block', fontWeight: 600 }}>
                Weekly summary
              </span>
              <span className="muted" style={{ fontSize: 13 }}>
                Spent, budget left, categories over, bills due
              </span>
            </span>
            <input
              type="checkbox"
              role="switch"
              checked={weeklyEnabled}
              onChange={(e) => setWeeklyEnabled(e.target.checked)}
            />
          </label>
          {weeklyEnabled && (
            <div style={{ display: 'flex', gap: 12 }}>
              <div className="field" style={{ flex: 1, minWidth: 0 }}>
                <label htmlFor="alert-day">Day</label>
                <select
                  id="alert-day"
                  value={day}
                  onChange={(e) => setDay(Number(e.target.value))}
                >
                  {DAYS.map((d, i) => (
                    <option key={d} value={i}>
                      {d}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field" style={{ flex: 1, minWidth: 0 }}>
                <label htmlFor="alert-hour">Time</label>
                <select
                  id="alert-hour"
                  value={hour}
                  onChange={(e) => setHour(Number(e.target.value))}
                >
                  {Array.from({ length: 24 }, (_, h) => (
                    <option key={h} value={h}>
                      {hourLabel(h)}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}
          <p className="muted" style={{ fontSize: 13, margin: '12px 0 0' }}>
            Times are Eastern. Alerts also go to your private Slack channel.
          </p>
          <button
            className="btn btn-secondary"
            style={{ marginTop: 12 }}
            disabled={digestBusy}
            onClick={sendDigest}
          >
            {digestBusy ? 'Sending…' : 'Send summary now'}
          </button>
          {digestMsg && (
            <p className="muted" style={{ fontSize: 13, margin: '8px 0 0' }}>
              {digestMsg}
            </p>
          )}
        </div>
      )}

      {settings && (
        <button className="btn" onClick={save} disabled={saving}>
          {saving ? 'Saving…' : 'Save'}
        </button>
      )}
    </section>
  );
}
