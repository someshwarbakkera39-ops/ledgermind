import type express from 'express';
import { cert, getApp, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { resolveFirebaseProjectId } from '../config/env.ts';

export interface VerifiedAuthUser {
  uid: string;
  email: string;
  name: string;
  emailVerified: boolean;
}

declare global {
  namespace Express {
    interface Request {
      authUser?: VerifiedAuthUser;
    }
  }
}

let cachedAdminApp: App | null = null;

function getAdminApp(): App {
  if (cachedAdminApp) return cachedAdminApp;
  if (getApps().length > 0) {
    cachedAdminApp = getApp();
    return cachedAdminApp;
  }

  const projectId = resolveFirebaseProjectId();

  // Option A: Full service account JSON in Vercel / server env
  const serviceAccountJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  if (serviceAccountJson) {
    const parsed = JSON.parse(serviceAccountJson) as {
      project_id?: string;
      client_email?: string;
      private_key?: string;
    };
    cachedAdminApp = initializeApp({
      credential: cert({
        projectId: parsed.project_id || projectId || undefined,
        clientEmail: parsed.client_email,
        privateKey: parsed.private_key?.replace(/\\n/g, '\n'),
      }),
      projectId: parsed.project_id || projectId || undefined,
    });
    return cachedAdminApp;
  }

  // Option B: Split client email + private key env vars
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL?.trim();
  const privateKey = process.env.FIREBASE_PRIVATE_KEY?.trim();
  if (clientEmail && privateKey && projectId) {
    cachedAdminApp = initializeApp({
      credential: cert({
        projectId,
        clientEmail,
        privateKey: privateKey.replace(/\\n/g, '\n'),
      }),
      projectId,
    });
    return cachedAdminApp;
  }

  // Option C: Project ID only (verifyIdToken validates Google public keys for this projectId)
  if (!projectId) {
    throw new Error(
      'Firebase projectId is not configured. Set FIREBASE_PROJECT_ID or FIREBASE_SERVICE_ACCOUNT_JSON.'
    );
  }
  cachedAdminApp = initializeApp({ projectId });
  return cachedAdminApp;
}

export type TokenVerifier = (token: string) => Promise<VerifiedAuthUser>;

export const verifyFirebaseIdToken: TokenVerifier = async (token: string) => {
  const adminApp = getAdminApp();
  const decoded = await getAuth(adminApp).verifyIdToken(token);
  if (decoded.email_verified !== true) {
    throw new Error('Your Google account email is not verified.');
  }
  return {
    uid: decoded.uid,
    email: String(decoded.email || ''),
    name: String(decoded.name || decoded.email || 'Finance User'),
    emailVerified: Boolean(decoded.email_verified),
  };
};

export function createFirebaseAuthMiddleware(verifier: TokenVerifier = verifyFirebaseIdToken) {
  return async (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const header = req.headers.authorization || '';
    if (!header.startsWith('Bearer ')) {
      res.status(401).json({ error: '401 Login expired or missing authorization token. Please sign in again.' });
      return;
    }

    const token = header.slice('Bearer '.length).trim();
    if (!token) {
      res.status(401).json({ error: '401 Login expired: empty Firebase ID token.' });
      return;
    }

    try {
      req.authUser = await verifier(token);
      next();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Invalid or expired Firebase ID token.';
      res.status(401).json({ error: `401 Login expired or unauthorized: ${msg}` });
    }
  };
}
