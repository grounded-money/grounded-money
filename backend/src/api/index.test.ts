import { describe, expect, it } from 'vitest';
import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import { handler } from './index.js';

function event(method: string, path: string, headers: Record<string, string> = {}) {
  return {
    version: '2.0',
    routeKey: `${method} ${path}`,
    rawPath: path,
    rawQueryString: '',
    headers,
    requestContext: {
      http: { method, path, protocol: 'HTTP/1.1', sourceIp: '127.0.0.1', userAgent: 'test' },
      requestId: 'test',
      routeKey: `${method} ${path}`,
      stage: '$default',
      time: '',
      timeEpoch: 0,
      domainName: 'localhost',
      domainPrefix: 'localhost',
      accountId: 'test',
      apiId: 'test',
    },
    isBase64Encoded: false,
  } as unknown as APIGatewayProxyEventV2;
}

describe('api', () => {
  it('GET /health is public', async () => {
    const res = await handler(event('GET', '/health'));
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toEqual({ ok: true });
  });

  it('GET /settings requires auth', async () => {
    const res = await handler(event('GET', '/settings'));
    expect(res.statusCode).toBe(401);
    expect(JSON.parse(res.body)).toEqual({ errors: ['Unauthorized'] });
  });

  it('unknown route requires auth', async () => {
    const res = await handler(event('GET', '/nope'));
    expect(res.statusCode).toBe(401);
  });

  it('CORS header only set for allowed origin', async () => {
    process.env.ALLOWED_ORIGIN = 'https://grounded-money.github.io';
    const allowed = await handler(
      event('GET', '/health', { origin: 'https://grounded-money.github.io' }),
    );
    expect(allowed.headers['access-control-allow-origin']).toBe(
      'https://grounded-money.github.io',
    );
    const denied = await handler(
      event('GET', '/health', { origin: 'https://evil.example.com' }),
    );
    expect(denied.headers['access-control-allow-origin']).toBeUndefined();
  });
});
