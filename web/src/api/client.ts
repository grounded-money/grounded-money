import { config } from '../config';
import { getAccessToken } from '../auth/cognito';

export async function api<T = unknown>(
  path: string,
  options: { method?: string; body?: unknown } = {},
): Promise<T> {
  const token = await getAccessToken();
  const res = await fetch(`${config.apiUrl}${path}`, {
    method: options.method ?? 'GET',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${token}`,
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const data = (await res.json().catch(() => ({}))) as { errors?: string[] } & T;
  if (!res.ok) {
    throw new Error(data.errors?.join(', ') ?? `Request failed (${res.status})`);
  }
  return data;
}
