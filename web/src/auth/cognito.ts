import {
  AuthenticationDetails,
  CognitoUser,
  CognitoUserPool,
  CognitoUserSession,
} from 'amazon-cognito-identity-js';
import { config } from '../config';

const userPool = new CognitoUserPool({
  UserPoolId: config.cognitoUserPoolId,
  ClientId: config.cognitoClientId,
});

export type AuthState =
  | { status: 'loading' }
  | { status: 'signedOut' }
  | { status: 'newPassword'; user: CognitoUser }
  | { status: 'mfaSetup'; user: CognitoUser; secret: string }
  | { status: 'mfaCode'; user: CognitoUser }
  | { status: 'signedIn'; email?: string };

function emailFromSession(session: CognitoUserSession): string | undefined {
  try {
    const payload = JSON.parse(
      atob(session.getIdToken().getJwtToken().split('.')[1]),
    );
    return payload.email ?? payload['cognito:username'];
  } catch {
    return undefined;
  }
}

function sessionError(err: Error): Error {
  return err;
}

export function restoreSession(): Promise<AuthState> {
  return new Promise((resolve) => {
    const user = userPool.getCurrentUser();
    if (!user) return resolve({ status: 'signedOut' });
    user.getSession((err: Error | null, session: CognitoUserSession | null) => {
      if (err || !session) return resolve({ status: 'signedOut' });
      if (session.isValid()) {
        return resolve({ status: 'signedIn', email: emailFromSession(session) });
      }
      const refreshToken = session.getRefreshToken();
      user.refreshSession(refreshToken, (refreshErr: Error | null) => {
        if (refreshErr) {
          user.signOut();
          return resolve({ status: 'signedOut' });
        }
        user.getSession((err2: Error | null, session2: CognitoUserSession | null) => {
          if (err2 || !session2 || !session2.isValid()) {
            return resolve({ status: 'signedOut' });
          }
          resolve({ status: 'signedIn', email: emailFromSession(session2) });
        });
      });
    });
  });
}

function getSessionAsync(
  user: CognitoUser,
): Promise<CognitoUserSession> {
  return new Promise((resolve, reject) => {
    user.getSession((err: Error | null, session: CognitoUserSession | null) => {
      if (err) return reject(sessionError(err));
      if (!session) return reject(new Error('No session'));
      if (session.isValid()) return resolve(session);
      user.refreshSession(session.getRefreshToken(), (refreshErr: Error | null) => {
        if (refreshErr) return reject(sessionError(refreshErr));
        user.getSession((err2: Error | null, session2: CognitoUserSession | null) => {
          if (err2 || !session2 || !session2.isValid()) {
            return reject(new Error('Session expired'));
          }
          resolve(session2);
        });
      });
    });
  });
}

export async function getAccessToken(): Promise<string> {
  const user = userPool.getCurrentUser();
  if (!user) throw new Error('Not signed in');
  const session = await getSessionAsync(user);
  return session.getAccessToken().getJwtToken();
}

export function signIn(
  email: string,
  password: string,
): Promise<AuthState> {
  return new Promise((resolve, reject) => {
    const user = new CognitoUser({ Username: email, Pool: userPool });
    const authDetails = new AuthenticationDetails({
      Username: email,
      Password: password,
    });
    user.authenticateUser(authDetails, {
      onSuccess: (session) =>
        resolve({ status: 'signedIn', email: emailFromSession(session) }),
      onFailure: (err) => reject(err),
      mfaSetup: () => {
        user.associateSoftwareToken({
          associateSecretCode: (secret: string) =>
            resolve({ status: 'mfaSetup', user, secret }),
          onFailure: (err: Error) => reject(err),
        });
      },
      totpRequired: () => resolve({ status: 'mfaCode', user }),
      mfaRequired: () => resolve({ status: 'mfaCode', user }),
      newPasswordRequired: () =>
        resolve({ status: 'newPassword', user }),
    });
  });
}

export function completeNewPassword(
  user: CognitoUser,
  newPassword: string,
): Promise<AuthState> {
  return new Promise((resolve, reject) => {
    user.completeNewPasswordChallenge(newPassword, {}, {
      onSuccess: (session) =>
        resolve({ status: 'signedIn', email: emailFromSession(session) }),
      onFailure: (err: Error) => reject(err),
      mfaSetup: () => {
        user.associateSoftwareToken({
          associateSecretCode: (secret: string) =>
            resolve({ status: 'mfaSetup', user, secret }),
          onFailure: (err: Error) => reject(err),
        });
      },
      totpRequired: () => resolve({ status: 'mfaCode', user }),
      mfaRequired: () => resolve({ status: 'mfaCode', user }),
    });
  });
}

export function confirmMfaSetup(
  user: CognitoUser,
  code: string,
): Promise<AuthState> {
  return new Promise((resolve, reject) => {
    user.verifySoftwareToken(code, 'grounded-money', {
      onSuccess: (session) =>
        resolve({ status: 'signedIn', email: emailFromSession(session) }),
      onFailure: (err: Error) => reject(err),
    });
  });
}

export function confirmMfaCode(
  user: CognitoUser,
  code: string,
): Promise<AuthState> {
  return new Promise((resolve, reject) => {
    user.sendMFACode(
      code,
      {
        onSuccess: (session) =>
          resolve({ status: 'signedIn', email: emailFromSession(session) }),
        onFailure: (err: Error) => reject(err),
      },
      'SOFTWARE_TOKEN_MFA',
    );
  });
}

export function signOut() {
  const user = userPool.getCurrentUser();
  user?.signOut();
}
