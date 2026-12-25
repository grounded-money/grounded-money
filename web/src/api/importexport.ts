import { api } from './client';

export interface ImportPreview {
  stats: {
    rows: number;
    duplicates: number;
    matched: number;
    splitRows: number;
    newRows: number;
    uncertainRows: number;
    minDate: string | null;
    maxDate: string | null;
  };
  accounts: {
    key: string;
    label: string;
    institution: string;
    mask: string | null;
    isNew: boolean;
  }[];
  newCategories: string[];
  newTags: string[];
  uncertain: {
    row: number;
    name: string;
    amount: number;
    date: string;
    reason: string;
  }[];
  unparsed: { row: number; error: string }[];
}

export interface ImportResult {
  batch: {
    id: string;
    filename: string | null;
    createdAt: string;
    counts: Record<string, number>;
  };
  preview: ImportPreview;
}

export interface ImportBatch {
  id: string;
  filename: string | null;
  createdAt: string;
  undone: boolean;
  counts: Record<string, number>;
  created: number;
  matched: number;
}

export function previewImport(csv: string, filename?: string) {
  return api<ImportPreview>('/import/preview', {
    method: 'POST',
    body: { csv, filename },
  });
}

export function commitImport(csv: string, filename?: string) {
  return api<ImportResult>('/import/commit', {
    method: 'POST',
    body: { csv, filename },
  });
}

export function listImports() {
  return api<{ imports: ImportBatch[] }>('/imports');
}

export function undoImport(id: string) {
  return api<{ ok: boolean }>(`/import/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export function exportTransactions() {
  return api<{ csv: string; count: number }>('/export');
}
