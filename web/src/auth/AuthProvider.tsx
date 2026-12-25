import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { AuthContext, type AuthContextValue } from './AuthContext';
import {
  completeNewPassword as cognitoCompleteNewPassword,
  confirmMfaCode,
  confirmMfaSetup,
  restoreSession,
  signIn as cognitoSignIn,
  signOut as cognitoSignOut,
  type AuthState,
} from './cognito';
import type { CognitoUser } from 'amazon-cognito-identity-js';

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({ status: 'loading' });

  useEffect(() => {
    restoreSession().then(setState);
  }, []);

  const value: AuthContextValue = {
    state,
    signIn: useCallback(async (email: string, password: string) => {
      setState(await cognitoSignIn(email, password));
    }, []),
    completeNewPassword: useCallback(
      async (user: CognitoUser, newPassword: string) => {
        setState(await cognitoCompleteNewPassword(user, newPassword));
      },
      [],
    ),
    verifyMfaSetup: useCallback(async (user: CognitoUser, code: string) => {
      setState(await confirmMfaSetup(user, code));
    }, []),
    verifyMfaCode: useCallback(async (user: CognitoUser, code: string) => {
      setState(await confirmMfaCode(user, code));
    }, []),
    signOut: useCallback(() => {
      cognitoSignOut();
      setState({ status: 'signedOut' });
    }, []),
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
