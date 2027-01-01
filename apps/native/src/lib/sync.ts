import {
  MAX_PUSH_FAILURES,
  SYNC_REQUEST_TIMEOUT_MS,
  type SyncContext,
  createSyncStatusStore,
  drainOutbox,
  runSyncCycle,
} from "@jim/core";
import { isAuthRetryableFetchError } from "@supabase/supabase-js";
import { AppState } from "react-native";
import { APP_VERSION } from "./app-version";
import { readAccount } from "./auth/account";
import { authorizedFetch } from "./auth/authorized-fetch";
import { supabase } from "./auth/supabase";
import { openStore } from "./db";
import { env } from "./env";
import { saveSettings } from "./settings";

export const syncStatus = createSyncStatusStore();

/** Set while signing out, so a cycle in flight can't write rows back after the wipe. */
let paused = false;

const request = authorizedFetch(
  {
    async session() {
      if (paused) throw new Error("Sync is paused");
      const { data, error } = await supabase.auth.getSession();
      if (error && isAuthRetryableFetchError(error)) throw error;
      return data.session
        ? { accessToken: data.session.access_token, userId: data.session.user.id }
        : null;
    },
    accountId: async () => (await readAccount(await openStore()))?.id ?? null,
  },
  fetch,
);

async function context(): Promise<SyncContext> {
  return {
    store: await openStore(),
    status: syncStatus,
    fetch: request,
    baseUrl: env.jimUrl,
    appVersion: `native-ios ${APP_VERSION}`,
  };
}

/** Settings aren't synced rows: one cached copy, refreshed after each cycle, as on the web. */
async function refreshSettings(): Promise<void> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SYNC_REQUEST_TIMEOUT_MS);
  try {
    const response = await request(`${env.jimUrl}/api/settings`, { signal: controller.signal });
    if (!response.ok) return;
    const settings = await response.json();
    if (!paused) await saveSettings(await openStore(), settings);
  } catch {
    // No signal: the cached copy stands.
  } finally {
    clearTimeout(timer);
  }
}

let running: Promise<void> = Promise.resolve();

/** One full cycle, in the background. Failures show in `syncStatus`. */
export function syncNow(): Promise<void> {
  if (paused) return Promise.resolve();
  const cycle = context()
    .then(runSyncCycle)
    .then(async () => {
      if (syncStatus.get().kind === "synced") await refreshSettings();
    })
    .catch((error: unknown) => {
      console.error("[sync] cycle failed:", error);
    });
  running = Promise.all([running, cycle]).then(() => {});
  return cycle;
}

/** Tries to push what's queued, and returns how many changes would be lost by signing out now. */
export async function flushBeforeSignOut(): Promise<number> {
  const current = await context();
  await drainOutbox(current);
  return (await current.store.countOutbox(MAX_PUSH_FAILURES)).queued;
}

/** Stops syncing, waits out the cycle in flight, then empties this phone. */
export async function clearLocalData(): Promise<void> {
  paused = true;
  try {
    await running;
    await (await openStore()).clear();
    syncStatus.set({ kind: "synced" });
  } finally {
    paused = false;
  }
}

const SYNC_INTERVAL_MS = 60_000;

/** The foreground triggers of ADR-002: now, on return to the app, and every minute while it's open. */
export function startSync(): () => void {
  void syncNow();
  const subscription = AppState.addEventListener("change", (state) => {
    if (state === "active") void syncNow();
  });
  const interval = setInterval(() => {
    if (AppState.currentState === "active") void syncNow();
  }, SYNC_INTERVAL_MS);
  return () => {
    subscription.remove();
    clearInterval(interval);
  };
}
