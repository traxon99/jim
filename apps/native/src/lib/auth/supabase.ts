import { createClient } from "@supabase/supabase-js";
import * as SecureStore from "expo-secure-store";
import { AppState } from "react-native";
import { env } from "../env";

/** Readable once the phone has been unlocked after a restart, so a background sync can sign in. */
const KEYCHAIN = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };

const STORAGE_KEY = "jim-auth";

/** Supabase Auth with its session in the Keychain. Only auth: data goes through Jim's own API. */
export const supabase = createClient(env.supabaseUrl, env.supabaseAnonKey, {
  auth: {
    storageKey: STORAGE_KEY,
    storage: {
      getItem: (key) => SecureStore.getItemAsync(key, KEYCHAIN),
      setItem: (key, value) => SecureStore.setItemAsync(key, value, KEYCHAIN),
      removeItem: (key) => SecureStore.deleteItemAsync(key, KEYCHAIN),
    },
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false,
  },
});

// supabase-js can't see the app come and go, so its refresh timer is started
// and stopped here.
AppState.addEventListener("change", (state) => {
  if (state === "active") void supabase.auth.startAutoRefresh();
  else void supabase.auth.stopAutoRefresh();
});

/** Signs this phone out, and only this phone. */
export async function endSession(): Promise<void> {
  await supabase.auth.signOut({ scope: "local" });
  // With an expired token and no signal, supabase-js gives up before this.
  await SecureStore.deleteItemAsync(STORAGE_KEY, KEYCHAIN);
}
