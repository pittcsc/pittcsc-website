import React, {
  createContext,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
} from "react";
import { createAuthStore } from "../../lib/auth/store.mjs";
import {
  getAuthClient,
  fetchIdentity,
  hasStoredSession,
  requestDevTokenHash,
  watchStoredSession,
} from "../../lib/auth/client";
import DevPersonaSwitcher from "./DevPersonaSwitcher";

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [store] = useState(() =>
    createAuthStore({
      getClient: getAuthClient,
      fetchIdentity,
      requestDevToken: requestDevTokenHash,
      hasStoredSession,
      watchStoredSession,
    }),
  );
  useEffect(() => () => store.stop(), [store]);
  return (
    <AuthContext.Provider value={store}>
      {children}
      {process.env.NODE_ENV === "development" && <DevPersonaSwitcher />}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const store = useContext(AuthContext);
  // Gatsby also wraps each page's Head in its own AuthProvider. Starting the
  // store only where auth is used keeps that copy from repeating every check.
  useEffect(() => {
    void store.start();
  }, [store]);
  const state = useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
    store.getServerSnapshot,
  );
  return {
    ...state,
    connect: store.connect,
    retry: store.retry,
    revalidate: store.revalidate,
    signOut: store.signOut,
    requestCode: store.requestCode,
    verifyCode: store.verifyCode,
    devSignIn: store.devSignIn,
  };
}

export const wrapRootElement = ({ element }) => (
  <AuthProvider>{element}</AuthProvider>
);
