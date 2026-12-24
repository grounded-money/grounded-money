import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import { authenticate } from './lib/auth.js';
import { errors, ok, type JsonResult } from './lib/http.js';

type Handler = (
  event: APIGatewayProxyEventV2,
  auth: { sub: string; email?: string },
) => Promise<JsonResult> | JsonResult;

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
};

export async function handler(
  event: APIGatewayProxyEventV2,
): Promise<JsonResult> {
  const route = `${event.requestContext.http.method} ${event.rawPath}`;

  const publicHandler = publicRoutes[route];
  if (publicHandler) return publicHandler(event, { sub: '' });

  const auth = await authenticate(event);
  if (!auth) return errors(401, ['Unauthorized'], event);

  const authedHandler = authedRoutes[route];
  if (!authedHandler) return errors(404, ['Not found'], event);
  return authedHandler(event, auth);
}
