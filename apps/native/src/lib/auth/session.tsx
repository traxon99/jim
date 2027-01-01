import { authErrorMessage } from "@jim/core";
import { isAuthRetryableFetchError } from "@supabase/supabase-js";
import { type ReactNode, createContext, useContext, useEffect, useState } from "react";
import { openStore } from "../db";
import { clearLocalData, startSync, syncNow } from "../sync";
import { type Account, readAccount, writeAccount } from "./account";
import { endSession, supabase } from "./supabase";

interface SessionValue {
  /** Undefined until the store has been read, null when signed out. */
  account: Account | null | undefined;
  /** Returns what to tell the user when it failed, or null. */
  signIn(email: string, password: string): Promise<string | null>;
  /** Removes the account and its data from this phone, synced or not. */
  signOut(): Promise<void>;
}

const SessionContext = createContext<SessionValue | null>(null);

export function useSession(): SessionValue {
  const value = useContext(SessionContext);
  if (!value) throw new Error("useSession needs a SessionProvider");
  return value;
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [account, setAccount] = useState<Account | null | undefined>(undefined);

  useEffect(() => {
    openStore().then(readAccount).then(setAccount);
  }, []);

  const signedIn = account != null;
  useEffect(() => (signedIn ? startSync() : undefined), [signedIn]);

  async function signIn(email: string, password: string): Promise<string | null> {
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) {
      return isAuthRetryableFetchError(error)
        ? "Can’t reach Jim. Try again."
        : authErrorMessage(error);
    }
    // Signing in again after a session ended: the phone still holds that account's data.
    if (account && account.id !== data.user.id) {
      await endSession();
      return `This phone has ${account.email}’s workouts. Sign out of that account first.`;
    }
    const next: Account = { id: data.user.id, email: data.user.email ?? email };
    await writeAccount(await openStore(), next);
    if (account) void syncNow();
    setAccount(next);
    return null;
  }

  async function signOut(): Promise<void> {
    await clearLocalData();
    await endSession();
    setAccount(null);
  }

  return (
    <SessionContext.Provider value={{ account, signIn, signOut }}>
      {children}
    </SessionContext.Provider>
  );
}
