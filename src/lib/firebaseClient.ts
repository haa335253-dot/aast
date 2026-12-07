import { initializeApp, getApps, deleteApp, type FirebaseApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  createUserWithEmailAndPassword,
  sendEmailVerification,
  sendPasswordResetEmail,
  signOut,
  type Auth,
} from 'firebase/auth';
import {
  doc,
  getDocFromServer,
  getFirestore,
  type Firestore,
} from 'firebase/firestore';
import rawAppletConfig from '../../firebase-applet-config.json';

export interface FirebaseAppletConfig {
  projectId: string;
  appId: string;
  apiKey: string;
  authDomain: string;
  firestoreDatabaseId: string;
  storageBucket: string;
  messagingSenderId: string;
  measurementId?: string;
  oAuthClientId?: string;
  recaptchaSiteKey?: string;
}

function readEnv(key: string): string {
  const metaEnv = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
  if (metaEnv && typeof metaEnv[key] === 'string' && metaEnv[key]?.trim()) {
    return metaEnv[key]!.trim();
  }
  return '';
}

export const firebaseConfig: FirebaseAppletConfig = {
  projectId: readEnv('VITE_FIREBASE_PROJECT_ID') || rawAppletConfig.projectId,
  appId: readEnv('VITE_FIREBASE_APP_ID') || rawAppletConfig.appId,
  apiKey: readEnv('VITE_FIREBASE_API_KEY') || rawAppletConfig.apiKey,
  authDomain: readEnv('VITE_FIREBASE_AUTH_DOMAIN') || rawAppletConfig.authDomain,
  firestoreDatabaseId:
    readEnv('VITE_FIREBASE_FIRESTORE_DATABASE_ID') || rawAppletConfig.firestoreDatabaseId,
  storageBucket: readEnv('VITE_FIREBASE_STORAGE_BUCKET') || rawAppletConfig.storageBucket,
  messagingSenderId:
    readEnv('VITE_FIREBASE_MESSAGING_SENDER_ID') || rawAppletConfig.messagingSenderId,
  measurementId: rawAppletConfig.measurementId || '',
  oAuthClientId: rawAppletConfig.oAuthClientId || '',
  recaptchaSiteKey: rawAppletConfig.recaptchaSiteKey || '',
};

export const firebaseConfigValid = Boolean(
  firebaseConfig.projectId &&
    firebaseConfig.apiKey &&
    firebaseConfig.authDomain &&
    firebaseConfig.appId
);

export const firebaseApp: FirebaseApp = getApps().length
  ? getApps()[0]
  : initializeApp(firebaseConfig);

export const firebaseAuth: Auth = getAuth(firebaseApp);

export const db: Firestore = firebaseConfig.firestoreDatabaseId
  ? getFirestore(firebaseApp, firebaseConfig.firestoreDatabaseId)
  : getFirestore(firebaseApp);

export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: firebaseAuth.currentUser?.uid ?? null,
      email: firebaseAuth.currentUser?.email ?? null,
      emailVerified: firebaseAuth.currentUser?.emailVerified ?? null,
      isAnonymous: firebaseAuth.currentUser?.isAnonymous ?? null,
      tenantId: firebaseAuth.currentUser?.tenantId ?? null,
      providerInfo:
        firebaseAuth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export interface ConnectionCheckResult {
  reachable: boolean;
  offline: boolean;
  errorMessage?: string;
}

export async function testConnection(): Promise<ConnectionCheckResult> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return { reachable: true, offline: false };
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    if (msg.toLowerCase().includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
      return { reachable: false, offline: true, errorMessage: msg };
    }
    // If Firebase responds with permission-denied before login, server reachability is still confirmed
    return { reachable: true, offline: false };
  }
}

void testConnection();

/**
 * Provisions a new Firebase Auth user via a secondary FirebaseApp instance so the
 * currently signed-in Super Admin session on the primary app is never disturbed.
 * Sends a verification email because Firestore Security Rules enforce email_verified == true.
 */
export async function provisionAuthUserWithSecondaryApp(
  email: string,
  password: string
): Promise<{ uid: string; email: string }> {
  const secondaryName = `provisioner_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const secondaryApp = initializeApp(firebaseConfig, secondaryName);
  const secondaryAuth = getAuth(secondaryApp);
  try {
    const cred = await createUserWithEmailAndPassword(secondaryAuth, email.trim(), password);
    try {
      await sendEmailVerification(cred.user);
    } catch (verifyErr) {
      console.warn('[provisionAuthUser] Failed to send verification email:', verifyErr);
    }
    const result = {
      uid: cred.user.uid,
      email: cred.user.email || email.trim(),
    };
    await signOut(secondaryAuth);
    return result;
  } finally {
    await deleteApp(secondaryApp).catch(() => undefined);
  }
}

export async function sendFirebasePasswordReset(email: string): Promise<void> {
  await sendPasswordResetEmail(firebaseAuth, email.trim());
}
