import type { APIGatewayProxyEventV2, APIGatewayProxyResultV2 } from 'aws-lambda';
import { CognitoJwtVerifier } from 'aws-jwt-verify';

let verifier: ReturnType<typeof CognitoJwtVerifier.create> | null = null;

function getVerifier() {
  if (!verifier) {
    verifier = CognitoJwtVerifier.create({
      userPoolId: process.env.COGNITO_USER_POOL_ID!,
      tokenUse: 'access',
      clientId: process.env.COGNITO_CLIENT_ID!,
    });
  }
  return verifier;
}

export interface AuthContext {
  sub: string;
  email?: string;
}

export async function authenticate(
  event: APIGatewayProxyEventV2,
): Promise<AuthContext | null> {
  const header = event.headers.authorization ?? event.headers.Authorization;
  if (!header?.startsWith('Bearer ')) return null;
  try {
    const payload = await getVerifier().verify(header.slice(7));
    return {
      sub: payload.sub as string,
      email: payload.username as string | undefined,
    };
  } catch {
    return null;
  }
}
