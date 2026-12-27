export interface JsonResult {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
}

export function json(
  statusCode: number,
  body: unknown,
  _event?: { headers?: Record<string, string | undefined> },
): JsonResult {
  return {
    statusCode,
    headers: { 'content-type': 'application/json' },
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
