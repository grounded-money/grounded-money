import {
  createHash,
  createPublicKey,
  verify as cryptoVerify,
  type JsonWebKey,
} from 'node:crypto';
import { getSecret } from './aws.js';
import { plaidBaseUrl } from './plaid.js';

function b64urlDecode(s: string): Buffer {
  return Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
}

function b64urlJson(s: string): Record<string, unknown> {
  return JSON.parse(b64urlDecode(s).toString('utf8')) as Record<string, unknown>;
}

export function bodyHashMatches(rawBody: string, expectedB64: string): boolean {
  const hash = createHash('sha256').update(rawBody, 'utf8').digest('base64');
  return hash === expectedB64;
}

async function fetchVerificationKey(kid: string) {
  const [clientId, secret] = await Promise.all([
    getSecret('/plaid/client-id'),
    getSecret('/plaid/secret'),
  ]);
  const res = await fetch(`${plaidBaseUrl()}/webhook_verification_key/get`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ client_id: clientId, secret }),
  });
  if (!res.ok) throw new Error(`key fetch failed: ${res.status}`);
  const data = (await res.json()) as { key?: { kid?: string } & JsonWebKey };
  if (!data.key || data.key.kid !== kid) {
    throw new Error('verification key mismatch');
  }
  return data.key;
}

/**
 * Verify a Plaid-Verification JWT and the sha256 of the raw request body.
 * Returns the decoded webhook payload, or null if anything fails.
 */
export async function verifyPlaidWebhook(
  jwt: string,
  rawBody: string,
): Promise<Record<string, unknown> | null> {
  try {
    const parts = jwt.split('.');
    if (parts.length !== 3) return null;
    const [h, p, s] = parts;
    const header = b64urlJson(h);
    if (header.alg !== 'ES256' || typeof header.kid !== 'string') return null;

    const jwk = await fetchVerificationKey(header.kid);
    const key = createPublicKey({ key: jwk as JsonWebKey, format: 'jwk' });
    const ok = cryptoVerify(
      'sha256',
      Buffer.from(`${h}.${p}`, 'utf8'),
      { key, dsaEncoding: 'ieee-p1363' },
      b64urlDecode(s),
    );
    if (!ok) return null;

    const payload = b64urlJson(p);
    const iat = payload.iat;
    if (typeof iat === 'number' && Math.abs(Date.now() / 1000 - iat) > 300) {
      return null;
    }
    const hash = payload.request_body_sha256;
    if (typeof hash !== 'string' || !bodyHashMatches(rawBody, hash)) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}
