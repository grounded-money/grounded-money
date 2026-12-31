import { api } from './client';

/** All money fields in responses are integer cents. */
export interface Goal {
  id: string;
  name: string;
  target: number; // cents
  startDate: string; // YYYY-MM-DD
  targetDate: string; // YYYY-MM-DD
  savedSource: 'manual' | 'account';
  savedAmount: number | null; // cents, manual portion
  accountIds: string[];
  accountId: string | null; // legacy: first of accountIds
  accountName: string | null; // legacy: first of accountNames
  accountNames: string[];
  color: string | null;
  saved: number; // cents
  toGo: number;
  neededPerMonth: number;
  plannedSaved: number;
  behindBy: number;
  onTrack: boolean;
  series: { date: string; saved: number }[];
  createdAt: string;
  updatedAt: string;
}

export interface GoalBody {
  name?: string;
  /** Dollars — the API converts to cents. */
  target?: number;
  startDate?: string;
  targetDate?: string;
  /** Dollars already saved by hand (added to linked account balances). */
  savedAmount?: number;
  /** ACCT ids whose full balance counts toward saved. */
  accountIds?: string[];
  /** Legacy single-account field — prefer accountIds. */
  accountId?: string | null;
  savedSource?: 'manual' | 'account';
  color?: string | null;
}

export function getGoals() {
  return api<{ goals: Goal[] }>('/goals');
}

export function createGoal(body: GoalBody) {
  return api<{ goals: Goal[] }>('/goals', { method: 'POST', body });
}

export function updateGoal(id: string, body: GoalBody) {
  return api<{ goals: Goal[] }>(`/goals/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body,
  });
}

export function deleteGoal(id: string) {
  return api<{ ok: boolean }>(`/goals/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}
