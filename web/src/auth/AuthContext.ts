import { createContext, useContext } from 'react';
import type { CognitoUser } from 'amazon-cognito-identity-js';
import type { AuthState } from './cognito';

export interface AuthContextValue {
  state: AuthState;
  signIn: (email: string, password: string) => Promise<void>;
  completeNewPassword: (user: CognitoUser, newPassword: string) => Promise<void>;
  verifyMfaSetup: (user: CognitoUser, code: string) => Promise<void>;
  verifyMfaCode: (user: CognitoUser, code: string) => Promise<void>;
  signOut: () => void;
}

export const AuthContext = createContext<AuthContextValue>({
  state: { status: 'loading' },
  signIn: async () => {},
  completeNewPassword: async () => {},
  verifyMfaSetup: async () => {},
  verifyMfaCode: async () => {},
  signOut: () => {},
});

export function useAuth() {
  return useContext(AuthContext);
}
