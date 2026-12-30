import { useCallback, useEffect, useState } from 'react';
import { ChevronLeft } from 'lucide-react';
import {
  getSettings,
  updateSettings,
  type SettingsResponse,
} from '../api/recurring';
import { triggerDigest } from '../api/notifications';
import { ErrorState, Loading } from '../components/States';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function hourLabel(h: number) {
  const ampm = h < 12 ? 'AM' : 'PM';
  const hr = h % 12 === 0 ? 12 : h % 12;
  return `${hr} ${ampm}`;
}

export function Alerts({ onBack }: { onBack?: () => void }) {
  const [settings, setSettings] = useState<SettingsResponse | null>(null);
  const [first, setFirst] = useState('');
  const [second, setSecond] = useState('');
  const [priceChanges, setPriceChanges] = useState(true);
  const [weeklyEnabled, setWeeklyEnabled] = useState(true);
  const [day, setDay] = useState(0);
  const [hour, setHour] = useState(18);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [digestMsg, setDigestMsg] = useState('');
  const [digestBusy, setDigestBusy] = useState(false);

  useEffect(() => {
    getSettings()
      .then((s) => {
        setSettings(s);
        setFirst(String(s.budgetWarningThresholds[0] ?? ''));
        setSecond(
          s.budgetWarningThresholds[1] != null
            ? String(s.budgetWarningThresholds[1])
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
  }, []);

  const parsePct = (v: string) => {
    if (v.trim() === '') return null;
    const n = Number(v);
    return Number.isFinite(n) && n > 0 && n <= 1000 ? Math.round(n) : null;
  };

  const save = useCallback(async () => {
    const t1 = parsePct(first);
    const t2 = parsePct(second);
    if ((first.trim() !== '' && t1 === null) || (second.trim() !== '' && t2 === null)) {
      setError('Thresholds must be between 1 and 1000');
      return;
    }
    setSaving(true);
    setError('');
    setSaved(false);
    try {
      const thresholds = [t1, t2].filter((t): t is number => t !== null);
      const res = await updateSettings({
        budgetWarningThresholds: thresholds,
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
  }, [first, second, priceChanges, weeklyEnabled, day, hour]);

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
            Get notified when a budget gets close to its limit. Leave both
            empty to turn these off.
          </p>
          <div style={{ display: 'flex', gap: 12 }}>
            <div className="field" style={{ flex: 1, minWidth: 0 }}>
              <label htmlFor="alert-first">Warn at %</label>
              <input
                id="alert-first"
                inputMode="numeric"
                value={first}
                onChange={(e) => setFirst(e.target.value.replace(/[^0-9]/g, ''))}
                placeholder="90"
              />
            </div>
            <div className="field" style={{ flex: 1, minWidth: 0 }}>
              <label htmlFor="alert-second">Then at %</label>
              <input
                id="alert-second"
                inputMode="numeric"
                value={second}
                onChange={(e) => setSecond(e.target.value.replace(/[^0-9]/g, ''))}
                placeholder="100"
              />
            </div>
          </div>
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
