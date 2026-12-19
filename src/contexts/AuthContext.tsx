import React, { createContext, useContext, useEffect, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import { auth, googleProvider } from '../lib/firebase';
import { api } from '../services/api';

interface AuthContextValue {
  user: User | null;
  loading: boolean;
  signingIn: boolean;
  error: string | null;
  signInWithGoogle: () => Promise<void>;
  logout: () => Promise<void>;
  clearError: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const UNVERIFIED_EMAIL_ERROR = 'Your Google account email is not verified. Please verify it and try again.';

function mapFirebaseAuthError(err: unknown): string {
  const code = typeof err === 'object' && err && 'code' in err ? String((err as { code: string }).code) : '';
  switch (code) {
    case 'auth/popup-closed-by-user':
      return 'Sign-in popup was closed before completing. Click "Continue with Google" to try again.';
    case 'auth/popup-blocked':
      return 'Sign-in popup was blocked by your browser. Please allow popups for this site and try again.';
    case 'auth/cancelled-popup-request':
      return 'Another sign-in attempt is already in progress. Please complete or retry sign-in.';
    case 'auth/network-request-failed':
      return 'Network error while connecting to Google Sign-In. Please check your internet connection.';
    case 'auth/unauthorized-domain':
      return 'This domain is not authorized in Firebase Authentication. Add it under Authorized Domains in the Firebase Console.';
    default:
      return err instanceof Error ? err.message : 'Unable to sign in with Google. Please try again.';
  }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [signingIn, setSigningIn] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      if (!firebaseUser) {
        setUser(null);
        setLoading(false);
        return;
      }

      try {
        const tokenResult = await firebaseUser.getIdTokenResult();
        const isEmailVerified =
          firebaseUser.emailVerified === true && tokenResult.claims?.email_verified !== false;

        if (!isEmailVerified) {
          await signOut(auth);
          setUser(null);
          setError(UNVERIFIED_EMAIL_ERROR);
          setLoading(false);
          return;
        }

        setUser(firebaseUser);
        setError(null);
        void api
          .syncUserProfile({
            name: firebaseUser.displayName,
            email: firebaseUser.email,
            photoURL: firebaseUser.photoURL,
          })
          .catch((err) => {
            console.warn('MongoDB user sync warning:', err instanceof Error ? err.message : err);
          });
      } catch (err) {
        console.error('Auth verification error:', err);
        await signOut(auth).catch(() => {});
        setUser(null);
        setError('Unable to verify your Google session. Please sign in again.');
      } finally {
        setLoading(false);
      }
    });

    return unsubscribe;
  }, []);

  const signInWithGoogle = async () => {
    if (signingIn) return;
    setSigningIn(true);
    setError(null);
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      const tokenResult = await cred.user.getIdTokenResult();
      const isEmailVerified =
        cred.user.emailVerified === true && tokenResult.claims?.email_verified !== false;

      if (!isEmailVerified) {
        await signOut(auth);
        setUser(null);
        setError(UNVERIFIED_EMAIL_ERROR);
        return;
      }

      setUser(cred.user);
      void api
        .syncUserProfile({
          name: cred.user.displayName,
          email: cred.user.email,
          photoURL: cred.user.photoURL,
        })
        .catch((err) => {
          console.warn('MongoDB user profile sync warning:', err instanceof Error ? err.message : err);
        });
    } catch (err) {
      setError(mapFirebaseAuthError(err));
    } finally {
      setSigningIn(false);
    }
  };

  const logout = async () => {
    setError(null);
    await signOut(auth);
    setUser(null);
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        signingIn,
        error,
        signInWithGoogle,
        logout,
        clearError: () => setError(null),
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
