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
  requestDevTokenHash,
} from "../../lib/auth/client";
import DevPersonaSwitcher from "./DevPersonaSwitcher";

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [store] = useState(() =>
    createAuthStore({
      getClient: getAuthClient,
      fetchIdentity,
      requestDevToken: requestDevTokenHash,
    }),
  );
  useEffect(() => {
    void store.start();
    return () => store.stop();
  }, [store]);
  return (
    <AuthContext.Provider value={store}>
      {children}
      {process.env.NODE_ENV === "development" && <DevPersonaSwitcher />}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const store = useContext(AuthContext);
  const state = useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
    store.getServerSnapshot,
  );
  return {
    ...state,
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
