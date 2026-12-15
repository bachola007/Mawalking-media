import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { api, type Config, type User } from "./api";

interface AppState {
  config: Config | null;
  user: User | null;
  userLoaded: boolean;
  refreshUser: () => Promise<void>;
  setUser: (u: User | null) => void;
  signInOpen: boolean;
  openSignIn: (reason?: string) => void;
  closeSignIn: () => void;
  signInReason: string;
  toast: (msg: string) => void;
  toastMsg: string;
}

const Ctx = createContext<AppState>(null as unknown as AppState);

export function AppStateProvider({ children }: { children: ReactNode }) {
  const [config, setConfig] = useState<Config | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [userLoaded, setUserLoaded] = useState(false);
  const [signInOpen, setSignInOpen] = useState(false);
  const [signInReason, setSignInReason] = useState("");
  const [toastMsg, setToastMsg] = useState("");

  const refreshUser = useCallback(async () => {
    try {
      const r = await api<{ user: User | null }>("/api/me");
      setUser(r.user);
    } catch {
      /* offline: keep whatever we had */
    } finally {
      setUserLoaded(true);
    }
  }, []);

  useEffect(() => {
    api<Config>("/api/config").then(setConfig).catch(() => {});
    refreshUser();
  }, [refreshUser]);

  const toast = useCallback((msg: string) => {
    setToastMsg(msg);
    window.setTimeout(() => setToastMsg((m) => (m === msg ? "" : m)), 3500);
  }, []);

  return (
    <Ctx.Provider
      value={{
        config,
        user,
        userLoaded,
        refreshUser,
        setUser,
        signInOpen,
        signInReason,
        openSignIn: (reason = "") => {
          setSignInReason(reason);
          setSignInOpen(true);
        },
        closeSignIn: () => setSignInOpen(false),
        toast,
        toastMsg,
      }}
    >
      {children}
    </Ctx.Provider>
  );
}

export const useApp = () => useContext(Ctx);

/** Small data-loading hook with refresh. */
export function useLoad<T>(load: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const run = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setData(await load());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => {
    run();
  }, [run]);
  return { data, error, loading, reload: run, setData };
}
