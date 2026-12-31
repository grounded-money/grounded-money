import { api } from './client';
import type { Category, Rule, TagRecord } from '../types';

export function createCategory(body: {
  name: string;
  group: string;
  icon?: string;
  color?: string;
  fund?: boolean;
  fundMode?: 'manual' | 'auto';
  fundTarget?: number | null; // cents
  fundMonthly?: number | null; // cents
  fundStart?: string | null; // YYYY-MM
}) {
  return api<Category>('/categories', { method: 'POST', body });
}

export function updateCategory(
  id: string,
  body: {
    name?: string;
    hidden?: boolean;
    alertsMuted?: boolean;
    icon?: string;
    color?: string;
    group?: string;
    fund?: boolean;
    fundMode?: 'manual' | 'auto';
    fundTarget?: number | null;
    fundMonthly?: number | null;
    fundStart?: string | null;
  },
) {
  return api<{ ok: boolean }>(`/categories/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body,
  });
}

export function deleteCategory(id: string, reassignTo: string) {
  return api<{ ok: boolean; moved: number }>(
    `/categories/${encodeURIComponent(id)}`,
    { method: 'DELETE', body: { reassignTo } },
  );
}

export function getRules() {
  return api<{ rules: Rule[] }>('/rules');
}

export function createRule(body: {
  match: 'contains' | 'exact';
  text: string;
  actions: Rule['actions'];
  applyToPast?: boolean;
}) {
  return api<{ rule: Rule; applied: { matched: number; updated: number } | null }>(
    '/rules',
    { method: 'POST', body },
  );
}

export function updateRule(
  id: string,
  body: Partial<{
    text: string;
    match: 'contains' | 'exact';
    enabled: boolean;
    actions: Rule['actions'];
  }>,
) {
  return api<Rule>(`/rules/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body,
  });
}

export function deleteRule(id: string) {
  return api<{ ok: boolean }>(`/rules/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export function applyRule(id: string) {
  return api<{ matched: number; updated: number }>(
    `/rules/${encodeURIComponent(id)}/apply`,
    { method: 'POST' },
  );
}

export function previewRule(match: 'contains' | 'exact', text: string) {
  return api<{ count: number }>('/rules/preview', {
    method: 'POST',
    body: { match, text },
  });
}

export function getTags() {
  return api<{ tags: TagRecord[]; usedTags: string[] }>('/tags');
}

export function createTag(name: string) {
  return api<TagRecord>('/tags', { method: 'POST', body: { name } });
}

export function deleteTag(id: string) {
  return api<{ ok: boolean }>(`/tags/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}
