import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import { authenticate } from './lib/auth.js';
import { errors, ok, type JsonResult } from './lib/http.js';
import {
  createLinkToken,
  exchangePublicToken,
  listAccounts,
  listItems,
  refreshAllBalances,
  unlinkItem,
} from './lib/plaiddata.js';

type Auth = { sub: string; email?: string };
type Handler = (
  event: APIGatewayProxyEventV2,
  auth: Auth,
  body: Record<string, unknown>,
) => Promise<JsonResult> | JsonResult;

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

const publicRoutes: Record<string, Handler> = {
  'GET /health': async (event) => ok({ ok: true }, event),
};

const authedRoutes: Record<string, Handler> = {
  'GET /me': async (_event, auth) => ok({ sub: auth.sub, email: auth.email }),
  'GET /settings': async () =>
    ok({
      budgetWarningThresholds: [90, 100],
      weeklySummaryEnabled: true,
    }),

  'GET /accounts': async () => ok(await listAccounts()),

  'GET /plaid/items': async () => {
    const [items, accounts] = await Promise.all([listItems(), listAccounts()]);
    return ok({ items, accounts: accounts.accounts });
  },

  'POST /plaid/link-token': async (_event, auth, body) => {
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

  'POST /plaid/exchange': async (_event, auth, body) => {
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
      return ok(result);
    } catch (e) {
      return errors(
        502,
        [e instanceof Error ? e.message : 'Exchange failed'],
      );
    }
  },

  'POST /plaid/unlink': async (_event, _auth, body) => {
    const itemId = body.itemId;
    if (typeof itemId !== 'string' || !itemId) {
      return errors(400, ['itemId is required']);
    }
    await unlinkItem(itemId);
    return ok({ ok: true });
  },

  'POST /plaid/refresh': async () => ok({ results: await refreshAllBalances() }),
};

export async function handler(
  event: APIGatewayProxyEventV2,
): Promise<JsonResult> {
  const route = `${event.requestContext.http.method} ${event.rawPath}`;

  const publicHandler = publicRoutes[route];
  if (publicHandler) return publicHandler(event, { sub: '' }, {});

  const auth = await authenticate(event);
  if (!auth) return errors(401, ['Unauthorized'], event);

  const authedHandler = authedRoutes[route];
  if (!authedHandler) return errors(404, ['Not found'], event);
  return authedHandler(event, auth, parseBody(event));
}
