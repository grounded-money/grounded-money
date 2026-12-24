export interface JsonResult {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
}

function corsHeaders(event?: { headers?: Record<string, string | undefined> }) {
  const origin = event?.headers?.origin ?? event?.headers?.Origin;
  const allowed = process.env.ALLOWED_ORIGIN;
  const headers: Record<string, string> = {
    'content-type': 'application/json',
  };
  if (origin && origin === allowed) {
    headers['access-control-allow-origin'] = origin;
    headers['access-control-allow-headers'] = 'content-type, authorization';
    headers['access-control-allow-methods'] = 'GET, POST, PUT, PATCH, DELETE, OPTIONS';
    headers['vary'] = 'origin';
  }
  return headers;
}

export function json(
  statusCode: number,
  body: unknown,
  event?: { headers?: Record<string, string | undefined> },
): JsonResult {
  return {
    statusCode,
    headers: corsHeaders(event),
    body: JSON.stringify(body),
  };
}

export const ok = (body: unknown, event?: Parameters<typeof json>[2]) =>
  json(200, body, event);

export const errors = (
  statusCode: number,
  messages: string[],
  event?: Parameters<typeof json>[2],
) => json(statusCode, { errors: messages }, event);
