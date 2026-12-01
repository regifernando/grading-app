import { deleteApp, initializeApp } from "firebase/app";
import { connectAuthEmulator, getAuth, initializeAuth, inMemoryPersistence, type Auth } from "firebase/auth";
import { connectFirestoreEmulator, getFirestore } from "firebase/firestore";
import { connectFunctionsEmulator, getFunctions } from "firebase/functions";

const config = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
};

const app = Object.values(config).every(Boolean) ? initializeApp(config) : null;

export const firebase = app ? { auth: getAuth(app), db: getFirestore(app), functions: getFunctions(app) } : null;

const useEmulators = import.meta.env.DEV && import.meta.env.VITE_FIREBASE_EMULATORS === "true";
if (firebase && useEmulators) {
  connectAuthEmulator(firebase.auth, "http://127.0.0.1:9099", { disableWarnings: true });
  connectFirestoreEmulator(firebase.db, "127.0.0.1", 8080);
  connectFunctionsEmulator(firebase.functions, "127.0.0.1", 5001);
}

export function temporaryAuth() {
  const isolatedApp = initializeApp(config, `student-provision-${crypto.randomUUID()}`);
  const auth = initializeAuth(isolatedApp, { persistence: inMemoryPersistence });
  if (useEmulators) connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
  return { auth, dispose: () => deleteApp(isolatedApp) };
}

export function temporaryFirestore(auth: Auth) {
  const db = getFirestore(auth.app);
  if (useEmulators) connectFirestoreEmulator(db, "127.0.0.1", 8080);
  return db;
}
