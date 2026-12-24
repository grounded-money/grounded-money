export type CategoryGroup = 'bills' | 'spending' | 'income' | 'excluded';

export interface Category {
  id: string;
  name: string;
  group: CategoryGroup;
  icon: string;
  color: string;
}

const c = (
  id: string,
  name: string,
  group: CategoryGroup,
  icon: string,
  color: string,
): Category => ({ id, name, group, icon, color });

export const SEED_CATEGORIES: Category[] = [
  c('bills-utilities', 'Bills and Utilities', 'bills', 'receipt', '#F0B54D'),
  c('auto-transport', 'Auto and Transport', 'spending', 'car', '#5CC8B2'),
  c('car-maintenance', 'Car Maintenance', 'spending', 'wrench', '#8FA8FF'),
  c('charitable', 'Charitable Donations', 'spending', 'heart-handshake', '#93D177'),
  c('dining', 'Dining and Drinks', 'spending', 'utensils', '#F28B82'),
  c('family-care', 'Family Care', 'spending', 'baby', '#C9A7F5'),
  c('gifts', 'Gifts', 'spending', 'gift', '#F5C26B'),
  c('groceries', 'Groceries', 'spending', 'shopping-basket', '#93D177'),
  c('health-wellness', 'Health and Wellness', 'spending', 'heart-pulse', '#F28B82'),
  c('home-garden', 'Home and Garden', 'spending', 'home', '#A3B5AD'),
  c('house-supplies', 'House Supplies', 'spending', 'package', '#8FA8FF'),
  c('medical', 'Medical', 'spending', 'stethoscope', '#F28B82'),
  c('prepping', 'Prepping', 'spending', 'tent', '#93D177'),
  c('shopping', 'Shopping', 'spending', 'shopping-bag', '#C9A7F5'),
  c('fun-money', "Ben's Fun Money", 'spending', 'gamepad-2', '#F5C26B'),
  c('fun-money-2', "Kathryn's Fun Money", 'spending', 'music', '#8FA8FF'),
  c('income', 'Income', 'income', 'banknote', '#93D177'),
  c('uncategorized', 'Uncategorized', 'spending', 'tag', '#A3B5AD'),
  c('transfers', 'Transfers', 'excluded', 'arrow-left-right', '#4A6B86'),
  c('card-payments', 'Card Payments', 'excluded', 'credit-card', '#4A6B86'),
  c('reimbursements', 'Reimbursements', 'excluded', 'undo-2', '#4A6B86'),
];

const PFC_MAP: Record<string, string> = {
  FOOD_AND_DRINK: 'dining',
  TRANSPORTATION: 'auto-transport',
  TRAVEL: 'auto-transport',
  SHOPPING: 'shopping',
  ENTERTAINMENT: 'fun-money',
  PERSONAL_CARE: 'health-wellness',
  MEDICAL: 'medical',
  GENERAL_MERCHANDISE: 'shopping',
  HOME_IMPROVEMENT: 'home-garden',
  GOVERNMENT_AND_NON_PROFIT: 'charitable',
  INCOME: 'income',
  LOAN_PAYMENTS: 'bills-utilities',
  BANK_FEES: 'bills-utilities',
  RENT_AND_UTILITIES: 'bills-utilities',
  TRANSFER_IN: 'transfers',
  TRANSFER_OUT: 'transfers',
  LOAN_PAYMENTS_CREDIT_CARD_PAYMENT: 'card-payments',
};

export function categoryIdForPfc(primary: string | null | undefined): string {
  if (!primary) return 'uncategorized';
  return PFC_MAP[primary] ?? 'uncategorized';
}

export const CATEGORY_GROUP_LABELS: Record<CategoryGroup, string> = {
  bills: 'Bills',
  spending: 'Spending',
  income: 'Income',
  excluded: 'Excluded',
};
