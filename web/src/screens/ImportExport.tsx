import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, Download, FileUp, Undo2 } from 'lucide-react';
import {
  exportTransactions,
  listImports,
  previewImport,
  runImport,
  startImport,
  undoImport,
  type ImportBatch,
  type ImportPreview,
} from '../api/importexport';
import { formatMoney, timeAgo } from '../utils/format';
import { ErrorState } from '../components/States';

export function ImportExport({ onBack }: { onBack: () => void }) {
  const [imports, setImports] = useState<ImportBatch[]>([]);
  const [error, setError] = useState('');

  const loadImports = useCallback(async () => {
    try {
      const res = await listImports();
      setImports(res.imports.filter((i) => !i.undone));
    } catch {
      // list is nice-to-have; don't block the screen
    }
  }, []);

  useEffect(() => {
    loadImports();
  }, [loadImports]);

  return (
    <section aria-label="Import and export">
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          marginBottom: 12,
        }}
      >
        <button className="icon-btn" aria-label="Back" onClick={onBack}>
          <ArrowLeft size={22} />
        </button>
        <h2 style={{ margin: 0, fontSize: 18, flex: 1 }}>Import &amp; export</h2>
      </div>

      {error && <ErrorState message={error} />}

      <ExportCard setError={setError} />
      <ImportCard
        onCommitted={() => {
          loadImports();
        }}
        setError={setError}
      />

      {imports.length > 0 && (
        <div className="card" style={{ marginTop: 12, padding: '4px 16px' }}>
          <h3 style={{ margin: '12px 0 4px', fontSize: 15 }}>Past imports</h3>
          {imports.map((b) => (
            <ImportRow key={b.id} batch={b} onUndone={loadImports} />
          ))}
        </div>
      )}
    </section>
  );
}

function ExportCard({ setError }: { setError: (e: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState('');

  const download = async () => {
    setBusy(true);
    setError('');
    setDone('');
    try {
      const res = await exportTransactions();
      const blob = new Blob([res.csv], { type: 'text/csv' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'grounded-money-export.csv';
      a.click();
      URL.revokeObjectURL(url);
      setDone(`Exported ${res.count} transactions`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Export failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card" style={{ marginBottom: 12 }}>
      <h3 style={{ margin: '0 0 4px', fontSize: 16 }}>Export</h3>
      <p className="muted" style={{ margin: '0 0 12px', fontSize: 14 }}>
        Download all transactions as a CSV file.
      </p>
      <button className="btn" onClick={download} disabled={busy}>
        <span
          style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
        >
          <Download size={16} /> {busy ? 'Preparing…' : 'Download CSV'}
        </span>
      </button>
      {done && (
        <p className="muted" style={{ margin: '8px 0 0', fontSize: 13 }}>
          {done}
        </p>
      )}
    </div>
  );
}

function ImportCard({
  onCommitted,
  setError,
}: {
  onCommitted: () => void;
  setError: (e: string) => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<{ name: string; csv: string } | null>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [progress, setProgress] = useState('');
  const [result, setResult] = useState<string>('');

  const reset = () => {
    setFile(null);
    setPreview(null);
    setResult('');
    if (fileRef.current) fileRef.current.value = '';
  };

  const onFile = async (f: File | undefined) => {
    if (!f) return;
    setError('');
    setResult('');
    setPreview(null);
    const csv = await f.text();
    setFile({ name: f.name, csv });
    setPreviewing(true);
    try {
      setPreview(await previewImport(csv, f.name));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not read file');
      setFile(null);
    } finally {
      setPreviewing(false);
    }
  };

  const commit = async () => {
    if (!file) return;
    setCommitting(true);
    setError('');
    setProgress('Starting…');
    try {
      const started = await startImport(file.csv, file.name);
      const step = await runImport(started.batchId, (p, t) =>
        setProgress(`Importing… ${p} of ${t}`),
      );
      const c = step.counts;
      setResult(
        `Imported ${c.created} new, matched ${c.matched}` +
          (c.skipped ? `, skipped ${c.skipped}` : '') +
          `, skipped ${preview?.stats.duplicates ?? 0} duplicates.`,
      );
      reset();
      onCommitted();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Import failed');
    } finally {
      setCommitting(false);
      setProgress('');
    }
  };

  return (
    <div className="card" style={{ marginBottom: 12 }}>
      <h3 style={{ margin: '0 0 4px', fontSize: 16 }}>Import</h3>
      <p className="muted" style={{ margin: '0 0 12px', fontSize: 14 }}>
        Upload a Rocket Money CSV export. Nothing is saved until you confirm
        the preview.
      </p>

      <input
        ref={fileRef}
        type="file"
        accept=".csv,text/csv"
        style={{ display: 'none' }}
        onChange={(e) => onFile(e.target.files?.[0])}
      />
      {!file && (
        <button className="btn" onClick={() => fileRef.current?.click()}>
          <span
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
          >
            <FileUp size={16} /> Choose CSV file
          </span>
        </button>
      )}
      {file && (
        <div style={{ fontSize: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {file.name}
            </span>
            <button className="btn btn-secondary" onClick={reset}>
              Clear
            </button>
          </div>
          {previewing && <p className="muted">Reading file…</p>}
        </div>
      )}
      {result && <p style={{ color: 'var(--good)', fontSize: 14 }}>{result}</p>}

      {preview && <PreviewPanel preview={preview} />}

      {preview && file && (
        <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
          <button className="btn btn-secondary" onClick={reset}>
            Cancel
          </button>
          <button className="btn" onClick={commit} disabled={committing}>
            {committing
              ? progress || 'Importing…'
              : `Import ${preview.stats.newRows + preview.stats.matched + preview.stats.splitRows} transactions`}
          </button>
        </div>
      )}
    </div>
  );
}

function PreviewPanel({ preview }: { preview: ImportPreview }) {
  const s = preview.stats;
  const chips: [string, string][] = [
    ['Rows', String(s.rows)],
    ['New', String(s.newRows)],
    ['Matched to bank', String(s.matched)],
    ['Split', String(s.splitRows)],
    ['Duplicates', String(s.duplicates)],
    ['Needs review', String(s.uncertainRows)],
    ['Unparsed', String(preview.unparsed.length)],
  ];
  return (
    <div
      style={{
        marginTop: 12,
        borderTop: '1px solid var(--line)',
        paddingTop: 12,
      }}
    >
      {s.minDate && s.maxDate && (
        <p className="muted" style={{ margin: '0 0 8px', fontSize: 13 }}>
          {s.minDate} → {s.maxDate}
        </p>
      )}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(4, 1fr)',
          gap: 8,
          marginBottom: 12,
        }}
      >
        {chips.map(([label, value]) => (
          <div
            key={label}
            style={{
              background: 'var(--bg)',
              border: '1px solid var(--line)',
              borderRadius: 10,
              padding: '8px 6px',
              textAlign: 'center',
            }}
          >
            <div style={{ fontSize: 18, fontWeight: 700 }}>{value}</div>
            <div className="muted" style={{ fontSize: 11 }}>
              {label}
            </div>
          </div>
        ))}
      </div>

      {preview.accounts.length > 0 && (
        <div style={{ marginBottom: 10 }}>
          <div className="muted" style={{ fontSize: 13, marginBottom: 4 }}>
            Accounts
          </div>
          {preview.accounts.map((a) => (
            <div
              key={a.key}
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                fontSize: 14,
                padding: '3px 0',
              }}
            >
              <span>
                {a.label}
                {a.mask ? ` ···${a.mask}` : ''}
              </span>
              <span
                className="muted"
                style={{ fontSize: 12, color: a.isNew ? 'var(--warn)' : undefined }}
              >
                {a.isNew ? 'new account' : 'linked'}
              </span>
            </div>
          ))}
        </div>
      )}

      {(preview.newCategories.length > 0 || preview.newTags.length > 0) && (
        <p className="muted" style={{ fontSize: 13, margin: '0 0 10px' }}>
          {preview.newCategories.length > 0 &&
            `New categories: ${preview.newCategories.join(', ')}. `}
          {preview.newTags.length > 0 &&
            `New tags: ${preview.newTags.join(', ')}.`}
        </p>
      )}

      {preview.uncertain.length > 0 && (
        <div style={{ marginBottom: 10 }}>
          <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 4 }}>
            Needs review ({preview.stats.uncertainRows})
          </div>
          <p className="muted" style={{ fontSize: 12, margin: '0 0 4px' }}>
            These look like they may match bank transactions but are imported
            as new rows — check for duplicates after importing.
          </p>
          {preview.uncertain.slice(0, 8).map((u) => (
            <div
              key={u.row}
              className="muted"
              style={{ fontSize: 13, padding: '2px 0' }}
            >
              Row {u.row}: {u.name} · {formatMoney(u.amount, { cents: true })} ·{' '}
              {u.date} — {u.reason}
            </div>
          ))}
          {preview.uncertain.length > 8 && (
            <div className="muted" style={{ fontSize: 12 }}>
              …and {preview.uncertain.length - 8} more
            </div>
          )}
        </div>
      )}

      {preview.unparsed.length > 0 && (
        <div>
          <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 4 }}>
            Unparsed rows ({preview.unparsed.length})
          </div>
          {preview.unparsed.slice(0, 8).map((u) => (
            <div
              key={u.row}
              className="muted"
              style={{ fontSize: 13, padding: '2px 0' }}
            >
              Row {u.row}: {u.error}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function ImportRow({
  batch,
  onUndone,
}: {
  batch: ImportBatch;
  onUndone: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [resuming, setResuming] = useState(false);
  const [progress, setProgress] = useState('');
  const inProgress = batch.status === 'committing';
  const duplicates = batch.stats?.duplicates ?? batch.counts?.duplicates ?? 0;
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        padding: '10px 0',
        borderBottom: '1px solid var(--line)',
      }}
    >
      <span style={{ flex: 1, minWidth: 0 }}>
        <span style={{ display: 'block', fontSize: 15 }}>
          {batch.filename ?? 'CSV import'}
        </span>
        <span className="muted" style={{ fontSize: 12 }}>
          {timeAgo(batch.createdAt)} · {batch.created} added,{' '}
          {batch.matched} matched
          {duplicates > 0 ? `, ${duplicates} duplicates` : ''}
          {inProgress &&
            ` · importing… ${batch.cursor ?? 0} of ${batch.totalActions ?? '?'}`}
        </span>
      </span>
      {inProgress && (
        <button
          className="btn btn-secondary"
          style={{ minHeight: 34, padding: '4px 10px', fontSize: 13 }}
          disabled={resuming}
          onClick={async () => {
            setResuming(true);
            try {
              await runImport(batch.id, (p, t) =>
                setProgress(`Importing… ${p} of ${t}`),
              );
              onUndone();
            } finally {
              setResuming(false);
              setProgress('');
            }
          }}
        >
          {resuming ? progress || 'Resuming…' : 'Resume'}
        </button>
      )}
      {confirming ? (
        <span style={{ display: 'inline-flex', gap: 6 }}>
          <button
            className="btn"
            style={{
              minHeight: 34,
              padding: '4px 10px',
              fontSize: 13,
              background: 'var(--warn)',
              color: 'var(--warn-contrast)',
            }}
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await undoImport(batch.id);
                onUndone();
              } finally {
                setBusy(false);
                setConfirming(false);
              }
            }}
          >
            Undo
          </button>
          <button
            className="btn btn-secondary"
            style={{ minHeight: 34, padding: '4px 10px', fontSize: 13 }}
            onClick={() => setConfirming(false)}
          >
            Keep
          </button>
        </span>
      ) : (
        <button
          className="icon-btn"
          aria-label="Undo import"
          onClick={() => setConfirming(true)}
          style={{ width: 40, height: 40, color: 'var(--warn)' }}
        >
          <Undo2 size={16} />
        </button>
      )}
    </div>
  );
}
