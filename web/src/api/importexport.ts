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

export interface ImportStart {
  batchId: string;
  total: number;
  preview: ImportPreview;
}

export interface ImportStep {
  done: boolean;
  processed: number;
  total: number;
  counts: {
    created: number;
    matched: number;
    splitGroups: number;
    skipped?: number;
  };
}

export interface ImportBatch {
  id: string;
  filename: string | null;
  createdAt: string;
  undone: boolean;
  status?: string;
  totalActions?: number;
  cursor?: number;
  stats?: Record<string, number>;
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

export function startImport(csv: string, filename?: string) {
  return api<ImportStart>('/import/commit', {
    method: 'POST',
    body: { csv, filename },
  });
}

export function stepImport(id: string) {
  return api<ImportStep>(`/import/commit/${encodeURIComponent(id)}`, {
    method: 'POST',
    body: {},
  });
}

export async function runImport(
  batchId: string,
  onProgress?: (processed: number, total: number) => void,
): Promise<ImportStep> {
  let step = await stepImport(batchId);
  onProgress?.(step.processed, step.total);
  let guard = 0;
  while (!step.done && guard++ < 1000) {
    step = await stepImport(batchId);
    onProgress?.(step.processed, step.total);
  }
  return step;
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
