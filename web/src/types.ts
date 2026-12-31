export interface Account {
  SK: string;
  itemId: string;
  mask: string | null;
  name: string;
  officialName: string | null;
  nickname: string;
  type: string;
  subtype: string | null;
  current: number | null;
  available: number | null;
  limit: number | null;
  currency: string;
  hidden: boolean;
  manual: boolean;
  inNetWorth: boolean;
  apr?: number | null;
  loanOriginal?: number | null;
  isHome?: boolean;
  manualKind?: 'asset' | 'debt';
  assetGroup?: 'cash' | 'investments' | 'crypto' | 'other';
  debtKind?: 'credit' | 'loan';
  updatedAt: string;
}

export interface BankItem {
  SK: string;
  institution: string;
  institutionId: string | null;
  logo: string | null;
  status: string;
  lastSync: string | null;
  createdAt: string;
}

export interface AccountsResponse {
  accounts: Account[];
  items: BankItem[];
  connectionsUsed: number;
}

export interface LinkTokenResponse {
  link_token: string;
  connectionsUsed: number;
}

export type IgnoreState = 'none' | 'budget' | 'everything';

export interface Transaction {
  id: string;
  date: string; // YYYY-MM-DD
  month: string; // YYYY-MM
  accountId: string | null;
  amount: number; // integer cents, positive = money out
  name: string;
  customName?: string | null;
  merchantName?: string | null;
  description?: string | null;
  categoryId: string;
  plaidCategory?: string | null;
  note?: string | null;
  tags?: string[];
  ignore?: IgnoreState;
  taxDeductible?: boolean;
  reviewed?: boolean;
  pending?: boolean;
  recurringId?: string | null;
  source?: 'plaid' | 'manual' | 'import';
  splits?: SplitPart[];
}

export interface Category {
  id: string;
  name: string;
  group: 'bills' | 'spending' | 'income' | 'excluded';
  icon: string;
  color: string;
  hidden?: boolean;
  fund?: boolean;
  fundMode?: 'manual' | 'auto';
  alertsMuted?: boolean;
  fundTarget?: number | null; // cents
  fundMonthly?: number | null; // cents
  fundStart?: string | null; // YYYY-MM
}

export interface RuleActions {
  categoryId?: string;
  customName?: string;
  addTags?: string[];
  ignore?: IgnoreState;
}

export interface Rule {
  id: string;
  match: 'contains' | 'exact';
  text: string;
  actions: RuleActions;
  enabled: boolean;
  priority: number;
  matchCount?: number;
  createdAt: string;
  updatedAt: string;
}

export interface TagRecord {
  id: string;
  name: string;
  createdAt: string;
}

export interface SplitPart {
  categoryId: string;
  amount: number; // integer cents
}

export interface TransactionsResponse {
  transactions: Transaction[];
  total: number;
  reviewCount: number;
  /** All month partitions containing data (YYYY-MM, newest first). */
  months?: string[];
}

export interface TransactionPatch {
  name?: string;
  date?: string; // YYYY-MM-DD
  categoryId?: string;
  note?: string | null;
  tags?: string[];
  ignore?: IgnoreState;
  taxDeductible?: boolean;
  reviewed?: boolean;
}

export interface ManualTransactionBody {
  name: string;
  amount?: number; // dollars
  amountCents?: number;
  date?: string;
  categoryId?: string;
  accountId?: string | null;
  note?: string;
}
