import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import { authenticate } from './lib/auth.js';
import { errors, ok, type JsonResult } from './lib/http.js';
import {
  createLinkToken,
  exchangePublicToken,
  listAccounts,
  listItems,
  renameAccount,
  unlinkItem,
} from './lib/plaiddata.js';
import { updateItem } from './lib/db.js';
import { syncAll } from './lib/sync.js';
import {
  createManualTransaction,
  deleteTransaction,
  listTransactions,
  applyRuleToPast,
  putSplits,
  reviewCount,
  TxnError,
  updateTransaction,
  type TxnQuery,
} from './lib/transactions.js';
import {
  CategoryError,
  createCategory,
  deleteCategory,
  listCategories,
  updateCategory,
} from './lib/categories.js';
import {
  createRule,
  deleteRule,
  listRules,
  RuleError,
  ruleMatches,
  updateRule,
} from './lib/rules.js';
import { createTag, deleteTag, listTags, TagError } from './lib/tags.js';
import {
  startImport,
  stepImport,
  exportCsv,
  ImportError,
  listImports,
  previewImport,
  undoImport,
} from './lib/importer.js';
import { BudgetError, getBudgets, putBudgets } from './lib/budgets.js';
import { scanAll } from './lib/db.js';
import { getCategoryDetail, getSpending } from './lib/spending.js';
import {
  createWatchlist,
  deleteWatchlist,
  listWatchlists,
  watchlistTransactions,
  WatchError,
} from './lib/watchlists.js';
import {
  createRecurring,
  getSettings,
  listRecurring,
  putSettings,
  RecError,
  recurringTransactionMatches,
  updateRecurring,
} from './lib/recurring.js';
import {
  createManualItem,
  deleteManualItem,
  getNetWorth,
  NetWorthError,
  updateManualItem,
} from './lib/networth.js';
import { searchCoins } from './lib/crypto.js';
import {
  createGoal,
  deleteGoal,
  GoalError,
  listGoals,
  updateGoal,
} from './lib/goals.js';
import {
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  runDigest,
} from './lib/alerts.js';

type Auth = { sub: string; email?: string };
type Params = Record<string, string>;
type Handler = (
  event: APIGatewayProxyEventV2,
  auth: Auth,
  body: Record<string, unknown>,
  params: Params,
) => Promise<JsonResult> | JsonResult;

interface Route {
  method: string;
  pattern: string[];
  handler: Handler;
}

function compile(pattern: string): Route['pattern'] {
  return pattern.split('/').filter(Boolean);
}

function match(
  method: string,
  path: string,
  routes: Route[],
): { handler: Handler; params: Params } | null {
  const segs = path.split('/').filter(Boolean);
  for (const r of routes) {
    if (r.method !== method || r.pattern.length !== segs.length) continue;
    const params: Params = {};
    let okMatch = true;
    for (let i = 0; i < segs.length; i++) {
      const p = r.pattern[i];
      if (p.startsWith('{') && p.endsWith('}')) {
        params[p.slice(1, -1)] = decodeURIComponent(segs[i]);
      } else if (p !== segs[i]) {
        okMatch = false;
        break;
      }
    }
    if (okMatch) return { handler: r.handler, params };
  }
  return null;
}

function parseBody(event: APIGatewayProxyEventV2): Record<string, unknown> {
  if (!event.body) return {};
  try {
    const raw = event.isBase64Encoded
      ? Buffer.from(event.body, 'base64').toString('utf8')
      : event.body;
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return {};
  }
}

function txnQuery(event: APIGatewayProxyEventV2): TxnQuery {
  const qp = event.queryStringParameters ?? {};
  const q: TxnQuery = {};
  for (const k of [
    'month',
    'q',
    'accountId',
    'categoryId',
    'group',
    'pending',
    'ignored',
  ] as const) {
    const v = qp[k];
    if (typeof v === 'string' && v) q[k] = v;
  }
  const monthsParam = qp.months;
  if (typeof monthsParam === 'string' && monthsParam) {
    const list = [
      ...new Set(
        monthsParam
          .split(',')
          .map((s) => s.trim())
          .filter((m) => /^\d{4}-\d{2}$/.test(m)),
      ),
    ].slice(0, 12);
    if (list.length) q.months = list;
  }
  const limit = qp.limit ? parseInt(qp.limit, 10) : NaN;
  if (Number.isFinite(limit) && limit > 0) q.limit = Math.min(limit, 1000);
  const review = qp.review;
  if (review) q.review = review;
  return q;
}

const publicRoutes: Route[] = [
  {
    method: 'GET',
    pattern: compile('/health'),
    handler: async (event) => ok({ ok: true }, event),
  },
];

const authedRoutes: Route[] = [
  {
    method: 'GET',
    pattern: compile('/me'),
    handler: async (_e, auth) => ok({ sub: auth.sub, email: auth.email }),
  },
  {
    method: 'GET',
    pattern: compile('/settings'),
    handler: async () => ok(await getSettings()),
  },
  {
    method: 'PATCH',
    pattern: compile('/settings'),
    handler: async (_e, _a, body) => {
      try {
        return ok(await putSettings(body));
      } catch (e) {
        if (e instanceof RecError) return errors(400, [e.message]);
        throw e;
      }
    },
  },
  {
    method: 'GET',
    pattern: compile('/notifications'),
    handler: async () => ok(await listNotifications()),
  },
  {
    method: 'PATCH',
    pattern: compile('/notifications/{id}'),
    handler: async (_e, _a, body, params) => {
      const read = body.read !== false;
      const res = await markNotificationRead(params.id, read);
      if (!res) return errors(404, ['Notification not found']);
      return ok(res);
    },
  },
  {
    method: 'POST',
    pattern: compile('/notifications/read-all'),
    handler: async () => ok(await markAllNotificationsRead()),
  },
  {
    method: 'POST',
    pattern: compile('/alerts/digest'),
    handler: async () => ok(await runDigest({ force: true })),
  },

  {
    method: 'GET',
    pattern: compile('/recurring'),
    handler: async () => ok(await listRecurring()),
  },
  {
    method: 'GET',
    pattern: compile('/recurring/matches'),
    handler: async (event) => {
      const transactionId = event.queryStringParameters?.transactionId;
      if (typeof transactionId !== 'string' || !transactionId) {
        return errors(400, ['transactionId is required']);
      }
      try {
        return ok(await recurringTransactionMatches(transactionId));
      } catch (e) {
        if (e instanceof RecError) {
          return errors(e.message === 'Transaction not found' ? 404 : 400, [
            e.message,
          ]);
        }
        throw e;
      }
    },
  },
  {
    method: 'POST',
    pattern: compile('/recurring'),
    handler: async (_e, _a, body) => {
      try {
        return ok(await createRecurring(body));
      } catch (e) {
        if (e instanceof RecError) return errors(400, [e.message]);
        throw e;
      }
    },
  },
  {
    method: 'PATCH',
    pattern: compile('/recurring/{id}'),
    handler: async (_e, _a, body, params) => {
      try {
        return ok(await updateRecurring(params.id, body));
      } catch (e) {
        if (e instanceof RecError) {
          return errors(e.message === 'Bill not found' ? 404 : 400, [
            e.message,
          ]);
        }
        throw e;
      }
    },
  },

  {
    method: 'GET',
    pattern: compile('/accounts'),
    handler: async () => ok(await listAccounts()),
  },

  {
    method: 'POST',
    pattern: compile('/accounts'),
    handler: async (_e, _a, body) => {
      try {
        return ok(await createManualItem(body));
      } catch (e) {
        if (e instanceof NetWorthError) return errors(400, [e.message]);
        throw e;
      }
    },
  },

  {
    method: 'PATCH',
    pattern: compile('/accounts/{id}'),
    handler: async (_e, _a, body, params) => {
      const MANUAL_FIELDS = [
        'name',
        'amount',
        'current',
        'assetGroup',
        'debtKind',
        'apr',
        'limit',
        'loanOriginal',
        'cryptoSymbol',
        'cryptoQty',
        'isHome',
        'inNetWorth',
      ];
      const hasManual = MANUAL_FIELDS.some((k) => k in body);
      const hasNickname = typeof body.nickname === 'string';
      if (!hasManual && !hasNickname) {
        return errors(400, ['nothing to update']);
      }
      try {
        const renamed = hasNickname
          ? await renameAccount(params.id, body.nickname as string)
          : null;
        if (hasManual) {
          return ok(await updateManualItem(params.id, body));
        }
        return ok(renamed ?? { ok: true });
      } catch (e) {
        if (e instanceof NetWorthError) {
          return errors(e.message === 'Account not found' ? 404 : 400, [
            e.message,
          ]);
        }
        return errors(
          e instanceof Error && e.message === 'Account not found' ? 404 : 500,
          [e instanceof Error ? e.message : 'Update failed'],
        );
      }
    },
  },

  {
    method: 'DELETE',
    pattern: compile('/accounts/{id}'),
    handler: async (_e, _a, _b, params) => {
      try {
        return ok(await deleteManualItem(params.id));
      } catch (e) {
        if (e instanceof NetWorthError) {
          return errors(e.message === 'Account not found' ? 404 : 400, [
            e.message,
          ]);
        }
        throw e;
      }
    },
  },

  {
    method: 'GET',
    pattern: compile('/networth'),
    handler: async (event) => {
      const qp = event.queryStringParameters ?? {};
      return ok(await getNetWorth(qp.range, qp.includeHome), event);
    },
  },

  {
    method: 'GET',
    pattern: compile('/networth/coins'),
    handler: async (event) => {
      const qp = event.queryStringParameters ?? {};
      const q = typeof qp.q === 'string' ? qp.q : '';
      return ok({ coins: await searchCoins(q) }, event);
    },
  },

  {
    method: 'GET',
    pattern: compile('/plaid/items'),
    handler: async () => {
      const [items, accounts] = await Promise.all([listItems(), listAccounts()]);
      return ok({ items, accounts: accounts.accounts });
    },
  },

  {
    method: 'POST',
    pattern: compile('/plaid/link-token'),
    handler: async (_e, auth, body) => {
      const mode = body.mode === 'update' ? 'update' : 'create';
      const itemId = typeof body.itemId === 'string' ? body.itemId : undefined;
      try {
        return ok(await createLinkToken(auth.sub, mode, itemId));
      } catch (e) {
        return errors(
          502,
          [e instanceof Error ? e.message : 'Could not create link token'],
        );
      }
    },
  },

  {
    method: 'POST',
    pattern: compile('/plaid/exchange'),
    handler: async (_e, auth, body) => {
      const publicToken = body.public_token;
      if (typeof publicToken !== 'string' || !publicToken) {
        return errors(400, ['public_token is required']);
      }
      try {
        const result = await exchangePublicToken(
          publicToken,
          typeof body.institution_id === 'string'
            ? body.institution_id
            : undefined,
          auth.sub,
        );
        // Pull the initial 180 days of transactions right away.
        try {
          await syncAll();
        } catch {
          // balances already refreshed; transactions arrive via webhook/schedule
        }
        return ok(result);
      } catch (e) {
        return errors(
          502,
          [e instanceof Error ? e.message : 'Exchange failed'],
        );
      }
    },
  },

  {
    method: 'POST',
    pattern: compile('/plaid/reconnect'),
    handler: async (_e, _auth, body) => {
      const itemId = body.itemId;
      if (typeof itemId !== 'string' || !itemId) {
        return errors(400, ['itemId is required']);
      }
      await updateItem('ITEM', itemId, {
        status: 'ok',
        statusChangedAt: new Date().toISOString(),
      });
      try {
        await syncAll();
      } catch {
        // reconnect itself succeeded; sync retries on schedule/webhook
      }
      return ok({ ok: true });
    },
  },

  {
    method: 'POST',
    pattern: compile('/plaid/unlink'),
    handler: async (_e, _auth, body) => {
      const itemId = body.itemId;
      if (typeof itemId !== 'string' || !itemId) {
        return errors(400, ['itemId is required']);
      }
      await unlinkItem(itemId);
      return ok({ ok: true });
    },
  },

  {
    method: 'POST',
    pattern: compile('/plaid/refresh'),
    handler: async () => ok(await syncAll({ forcePlaidRefresh: true })),
  },
  {
    method: 'POST',
    pattern: compile('/sync'),
    handler: async () => ok(await syncAll()),
  },

  {
    method: 'GET',
    pattern: compile('/categories'),
    handler: async () => ok({ categories: await listCategories() }),
  },
  {
    method: 'POST',
    pattern: compile('/categories'),
    handler: async (_e, _a, body) => {
      try {
        return ok(await createCategory(body));
      } catch (e) {
        if (e instanceof CategoryError) return errors(400, [e.message]);
        throw e;
      }
    },
  },
  {
    method: 'PATCH',
    pattern: compile('/categories/{id}'),
    handler: async (_e, _a, body, params) => {
      try {
        return ok(await updateCategory(params.id, body));
      } catch (e) {
        if (e instanceof CategoryError) {
          return errors(e.message === 'Category not found' ? 404 : 400, [
            e.message,
          ]);
        }
        throw e;
      }
    },
  },
  {
    method: 'DELETE',
    pattern: compile('/categories/{id}'),
    handler: async (_e, _a, body, params) => {
      try {
        const reassignTo = String(body.reassignTo ?? '');
        if (!reassignTo) {
          return errors(400, ['reassignTo is required']);
        }
        return ok(await deleteCategory(params.id, reassignTo));
      } catch (e) {
        if (e instanceof CategoryError) return errors(400, [e.message]);
        throw e;
      }
    },
  },

  {
    method: 'GET',
    pattern: compile('/tags'),
    handler: async () => ok(await listTags()),
  },
  {
    method: 'POST',
    pattern: compile('/tags'),
    handler: async (_e, _a, body) => {
      try {
        return ok(await createTag(body));
      } catch (e) {
        if (e instanceof TagError) return errors(400, [e.message]);
        throw e;
      }
    },
  },
  {
    method: 'DELETE',
    pattern: compile('/tags/{id}'),
    handler: async (_e, _a, _b, params) => ok(await deleteTag(params.id)),
  },

  {
    method: 'GET',
    pattern: compile('/rules'),
    handler: async () => {
      const rules = await listRules();
      // One scan feeds every rule's match count.
      const all = await scanAll();
      const txns = all.filter(
        (r) => typeof r.PK === 'string' && r.PK.startsWith('TXN#'),
      );
      return ok({
        rules: rules.map((r) => ({
          ...r,
          matchCount: txns.filter((t) => ruleMatches(r, t)).length,
        })),
      });
    },
  },
  {
    method: 'POST',
    pattern: compile('/rules'),
    handler: async (_e, _a, body) => {
      try {
        const rule = await createRule(body);
        let applied = null;
        if (body.applyToPast === true) {
          applied = await applyRuleToPast(rule.id as string);
        }
        return ok({ rule, applied });
      } catch (e) {
        if (e instanceof RuleError) return errors(400, [e.message]);
        throw e;
      }
    },
  },
  {
    method: 'POST',
    pattern: compile('/rules/preview'),
    handler: async (_e, _a, body) => {
      const all = await scanAll();
      const txns = all.filter(
        (r) => typeof r.PK === 'string' && r.PK.startsWith('TXN#'),
      );
      const draft = {
        match: body.match === 'exact' ? ('exact' as const) : ('contains' as const),
        text: String(body.text ?? ''),
      };
      return ok({
        count: txns.filter((t) => ruleMatches(draft, t)).length,
      });
    },
  },
  {
    method: 'PATCH',
    pattern: compile('/rules/{id}'),
    handler: async (_e, _a, body, params) => {
      try {
        return ok(await updateRule(params.id, body));
      } catch (e) {
        if (e instanceof RuleError) {
          return errors(e.message === 'Rule not found' ? 404 : 400, [
            e.message,
          ]);
        }
        throw e;
      }
    },
  },
  {
    method: 'DELETE',
    pattern: compile('/rules/{id}'),
    handler: async (_e, _a, _b, params) => {
      try {
        return ok(await deleteRule(params.id));
      } catch (e) {
        if (e instanceof RuleError) return errors(404, [e.message]);
        throw e;
      }
    },
  },
  {
    method: 'POST',
    pattern: compile('/rules/{id}/apply'),
    handler: async (_e, _a, _b, params) => {
      try {
        return ok(await applyRuleToPast(params.id));
      } catch (e) {
        if (e instanceof TxnError) return errors(404, [e.message]);
        throw e;
      }
    },
  },

  {
    method: 'GET',
    pattern: compile('/transactions'),
    handler: async (event) => {
      const q = txnQuery(event);
      const skipReview = event.queryStringParameters?.skipReview === '1';
      const [result, review] = await Promise.all([
        listTransactions(q),
        skipReview
          ? Promise.resolve(0)
          : reviewCount(q.month === 'all' ? undefined : q.month),
      ]);
      return ok({ ...result, reviewCount: review });
    },
  },
  {
    method: 'POST',
    pattern: compile('/transactions'),
    handler: async (_e, _auth, body) => {
      try {
        return ok(await createManualTransaction(body));
      } catch (e) {
        if (e instanceof TxnError) return errors(400, [e.message]);
        throw e;
      }
    },
  },
  {
    method: 'PUT',
    pattern: compile('/transactions/{id}/splits'),
    handler: async (_e, _a, body, params) => {
      try {
        return ok(await putSplits(params.id, body.splits));
      } catch (e) {
        if (e instanceof TxnError) {
          return errors(e.message === 'Transaction not found' ? 404 : 400, [
            e.message,
          ]);
        }
        throw e;
      }
    },
  },
  {
    method: 'PATCH',
    pattern: compile('/transactions/{id}'),
    handler: async (_e, _auth, body, params) => {
      try {
        return ok(await updateTransaction(params.id, body));
      } catch (e) {
        if (e instanceof TxnError) {
          return errors(e.message === 'Transaction not found' ? 404 : 400, [
            e.message,
          ]);
        }
        throw e;
      }
    },
  },
  {
    method: 'DELETE',
    pattern: compile('/transactions/{id}'),
    handler: async (_e, _auth, _body, params) => {
      try {
        return ok(await deleteTransaction(params.id));
      } catch (e) {
        if (e instanceof TxnError) {
          return errors(e.message === 'Transaction not found' ? 404 : 400, [
            e.message,
          ]);
        }
        throw e;
      }
    },
  },

  {
    method: 'POST',
    pattern: compile('/import/preview'),
    handler: async (_e, _a, body) => {
      const csv = String(body.csv ?? '');
      if (!csv.trim()) return errors(400, ['csv is required']);
      try {
        return ok(await previewImport(csv));
      } catch (e) {
        if (e instanceof ImportError) return errors(400, [e.message]);
        throw e;
      }
    },
  },
  {
    method: 'POST',
    pattern: compile('/import/commit'),
    handler: async (_e, _a, body) => {
      const csv = String(body.csv ?? '');
      if (!csv.trim()) return errors(400, ['csv is required']);
      try {
        return ok(
          await startImport(
            csv,
            typeof body.filename === 'string' ? body.filename : undefined,
          ),
        );
      } catch (e) {
        if (e instanceof ImportError) return errors(400, [e.message]);
        throw e;
      }
    },
  },
  {
    method: 'POST',
    pattern: compile('/import/commit/{id}'),
    handler: async (_e, _a, _b, params) => {
      try {
        return ok(await stepImport(params.id));
      } catch (e) {
        if (e instanceof ImportError) {
          return errors(
            e.message === 'Import batch not found' ? 404 : 400,
            [e.message],
          );
        }
        throw e;
      }
    },
  },
  {
    method: 'GET',
    pattern: compile('/imports'),
    handler: async () => ok({ imports: await listImports() }),
  },
  {
    method: 'DELETE',
    pattern: compile('/import/{id}'),
    handler: async (_e, _a, _b, params) => {
      try {
        return ok(await undoImport(params.id));
      } catch (e) {
        if (e instanceof ImportError) {
          return errors(e.message === 'Import batch not found' ? 404 : 400, [
            e.message,
          ]);
        }
        throw e;
      }
    },
  },
  {
    method: 'GET',
    pattern: compile('/export'),
    handler: async () => ok(await exportCsv()),
  },

  {
    method: 'GET',
    pattern: compile('/spending'),
    handler: async (event) => {
      const qp = event.queryStringParameters ?? {};
      return ok(
        await getSpending(qp.range, qp.includeBills, qp.period),
        event,
      );
    },
  },
  {
    method: 'GET',
    pattern: compile('/spending/category/{id}'),
    handler: async (event, _a, _b, params) => {
      const monthsParam = event.queryStringParameters?.months;
      const months =
        monthsParam === undefined || monthsParam === '1'
          ? 1
          : monthsParam === '3'
            ? 3
            : monthsParam === '6'
              ? 6
              : monthsParam === '12'
                ? 12
                : null;
      if (months === null) {
        return errors(400, ['months must be 1, 3, 6, or 12'], event);
      }
      const qp = event.queryStringParameters ?? {};
      try {
        return ok(
          await getCategoryDetail(params.id, months, {
            start: qp.start,
            end: qp.end,
          }),
          event,
        );
      } catch (e) {
        if (e instanceof CategoryError) {
          return errors(e.message === 'Category not found' ? 404 : 400, [
            e.message,
          ]);
        }
        throw e;
      }
    },
  },

  {
    method: 'GET',
    pattern: compile('/watchlists'),
    handler: async () => ok({ watchlists: await listWatchlists() }),
  },
  {
    method: 'POST',
    pattern: compile('/watchlists'),
    handler: async (_e, _a, body) => {
      try {
        return ok(await createWatchlist(body));
      } catch (e) {
        if (e instanceof WatchError) return errors(400, [e.message]);
        throw e;
      }
    },
  },
  {
    method: 'GET',
    pattern: compile('/watchlists/{id}/transactions'),
    handler: async (event, _a, _b, params) => {
      const month = event.queryStringParameters?.month ?? '';
      try {
        return ok(await watchlistTransactions(params.id, month));
      } catch (e) {
        if (e instanceof WatchError) {
          return errors(e.message === 'Watch list not found' ? 404 : 400, [
            e.message,
          ]);
        }
        throw e;
      }
    },
  },
  {
    method: 'DELETE',
    pattern: compile('/watchlists/{id}'),
    handler: async (_e, _a, _b, params) => {
      try {
        return ok(await deleteWatchlist(params.id));
      } catch (e) {
        if (e instanceof WatchError) {
          return errors(e.message === 'Watch list not found' ? 404 : 400, [
            e.message,
          ]);
        }
        throw e;
      }
    },
  },

  {
    method: 'GET',
    pattern: compile('/goals'),
    handler: async () => ok(await listGoals()),
  },
  {
    method: 'POST',
    pattern: compile('/goals'),
    handler: async (_e, _a, body) => {
      try {
        return ok(await createGoal(body));
      } catch (e) {
        if (e instanceof GoalError) return errors(400, [e.message]);
        throw e;
      }
    },
  },
  {
    method: 'PATCH',
    pattern: compile('/goals/{id}'),
    handler: async (_e, _a, body, params) => {
      try {
        return ok(await updateGoal(params.id, body));
      } catch (e) {
        if (e instanceof GoalError) {
          return errors(e.message === 'Goal not found' ? 404 : 400, [
            e.message,
          ]);
        }
        throw e;
      }
    },
  },
  {
    method: 'DELETE',
    pattern: compile('/goals/{id}'),
    handler: async (_e, _a, _b, params) => {
      try {
        return ok(await deleteGoal(params.id));
      } catch (e) {
        if (e instanceof GoalError) {
          return errors(e.message === 'Goal not found' ? 404 : 400, [
            e.message,
          ]);
        }
        throw e;
      }
    },
  },

  {
    method: 'GET',
    pattern: compile('/budgets/{month}'),
    handler: async (_e, _a, _b, params) => {
      try {
        return ok(await getBudgets(params.month));
      } catch (e) {
        if (e instanceof BudgetError) return errors(400, [e.message]);
        throw e;
      }
    },
  },
  {
    method: 'PUT',
    pattern: compile('/budgets/{month}'),
    handler: async (_e, _a, body, params) => {
      try {
        return ok(await putBudgets(params.month, body));
      } catch (e) {
        if (e instanceof BudgetError) return errors(400, [e.message]);
        throw e;
      }
    },
  },
];

export async function handler(
  event: APIGatewayProxyEventV2,
): Promise<JsonResult> {
  const started = Date.now();
  const method = event.requestContext.http.method;
  const path = event.rawPath;

  let result: JsonResult;
  try {
    result = await route(method, path, event);
  } catch (e) {
    // Never log bodies or tokens — path, method and error name only.
    console.error(
      `[api] ${method} ${path} threw ${e instanceof Error ? e.name : 'unknown'}: ${e instanceof Error ? e.message : String(e)}`,
    );
    result = errors(500, ['Internal error'], event);
  }
  console.log(
    `[api] ${method} ${path} -> ${result.statusCode} ${Date.now() - started}ms`,
  );
  return result;
}

async function route(
  method: string,
  path: string,
  event: APIGatewayProxyEventV2,
): Promise<JsonResult> {
  const publicMatch = match(method, path, publicRoutes);
  if (publicMatch) {
    return publicMatch.handler(event, { sub: '' }, {}, publicMatch.params);
  }

  const auth = await authenticate(event);
  if (!auth) return errors(401, ['Unauthorized'], event);

  const authedMatch = match(method, path, authedRoutes);
  if (!authedMatch) return errors(404, ['Not found'], event);
  return authedMatch.handler(
    event,
    auth,
    parseBody(event),
    authedMatch.params,
  );
}
