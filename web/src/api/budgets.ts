import { api } from './client';

export interface BudgetRow {
  key: string;
  categoryId: string | null;
  name: string;
  group: 'bills' | 'spending' | 'income' | 'excluded';
  icon: string | null;
  color: string | null;
  limit: number | null; // cents
  spent: number; // cents, all spend
  budgetSpent: number; // cents, counts toward budget
  left: number | null; // cents
}

export interface BudgetsResponse {
  month: string;
  income: number | null;
  incomeActual: number;
  daysLeft: number;
  categories: BudgetRow[];
  totals: {
    limit: number;
    spent: number;
    budgetSpent: number;
    left: number | null;
    income: number | null;
    leftForSavings: number | null;
  };
  days: { date: string; cumulative: number }[];
  prevSpentMTD: number;
}

export function getBudgets(month: string) {
  return api<BudgetsResponse>(`/budgets/${encodeURIComponent(month)}`);
}

export function putBudgets(
  month: string,
  body: { income?: number | null; limits?: Record<string, number | null> },
) {
  return api<BudgetsResponse>(`/budgets/${encodeURIComponent(month)}`, {
    method: 'PUT',
    body,
  });
}
