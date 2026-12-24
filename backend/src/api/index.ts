import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import { authenticate } from './lib/auth.js';
import { errors, ok, type JsonResult } from './lib/http.js';
import {
  createLinkToken,
  exchangePublicToken,
  listAccounts,
  listItems,
  unlinkItem,
} from './lib/plaiddata.js';
import { updateItem } from './lib/db.js';
import { syncAll } from './lib/sync.js';
import {
  createManualTransaction,
  deleteTransaction,
  listCategories,
  listTransactions,
  reviewCount,
  TxnError,
  updateTransaction,
  type TxnQuery,
} from './lib/transactions.js';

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
    'pending',
    'ignored',
  ] as const) {
    const v = qp[k];
    if (typeof v === 'string' && v) q[k] = v;
  }
  const limit = qp.limit ? parseInt(qp.limit, 10) : NaN;
  if (Number.isFinite(limit) && limit > 0) q.limit = Math.min(limit, 1000);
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
    handler: async () =>
      ok({
        budgetWarningThresholds: [90, 100],
        weeklySummaryEnabled: true,
      }),
  },

  {
    method: 'GET',
    pattern: compile('/accounts'),
    handler: async () => ok(await listAccounts()),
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
    handler: async () => ok(await syncAll()),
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
    method: 'GET',
    pattern: compile('/transactions'),
    handler: async (event) => {
      const q = txnQuery(event);
      const [result, review] = await Promise.all([
        listTransactions(q),
        reviewCount(q.month === 'all' ? undefined : q.month),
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
];

export async function handler(
  event: APIGatewayProxyEventV2,
): Promise<JsonResult> {
  const method = event.requestContext.http.method;
  const path = event.rawPath;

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
