"use client";

import type { Result } from "@/lib/api/client";
import { useTodayKey } from "@/lib/injuries/use-injuries";
import { type Readiness, readinessFor } from "@jim/core";
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import {
  type GarminActivityItem,
  type GarminConnectionInfo,
  type GarminPullResult,
  type GarminReadinessData,
  type GarminWorkoutData,
  fetchGarminActivities,
  fetchGarminConnection,
  fetchGarminReadiness,
  fetchGarminWorkout,
  pullGarminData,
} from "./client-api";

export type Load<T> =
  | { status: "loading" }
  | { status: "error"; error: string }
  | { status: "ready"; value: T };

const LOADING = { status: "loading" } as const;

/**
 * One shared copy of a piece of server data (#524): every screen reads the
 * same one, so a change on one shows on the others. Loaded when the first
 * screen asks, and again each time the app comes back to the foreground. A
 * refresh that fails keeps what was already there.
 */
function sharedStore<T>(fetcher: () => Promise<Result<T>>) {
  let state: Load<T> = LOADING;
  let running: Promise<boolean> | null = null;
  const listeners = new Set<() => void>();

  function set(next: Load<T>) {
    state = next;
    for (const listener of listeners) listener();
  }
  // Single-flight (#532): several screens and the foreground can ask at once. Resolves to whether
  // it worked, for the button that asked.
  function refresh(): Promise<boolean> {
    running ??= fetcher()
      .then((result) => {
        if (result.ok) set({ status: "ready", value: result.value });
        else if (state.status !== "ready") set({ status: "error", error: result.error });
        return result.ok;
      })
      .finally(() => {
        running = null;
      });
    return running;
  }
  function onVisible() {
    if (document.visibilityState === "visible") void refresh();
  }
  function subscribe(listener: () => void): () => void {
    if (listeners.size === 0) {
      document.addEventListener("visibilitychange", onVisible);
      void refresh();
    }
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
      if (listeners.size === 0) document.removeEventListener("visibilitychange", onVisible);
    };
  }
  return {
    refresh,
    subscribe,
    get: () => state,
    patch(change: (value: T) => T) {
      if (state.status === "ready") set({ status: "ready", value: change(state.value) });
    },
  };
}

const connectionStore = sharedStore<GarminConnectionInfo>(async () => {
  const result = await fetchGarminConnection();
  // A personal key's data only comes when asked for, so opening the app asks (#972).
  if (result.ok && result.value.viaKey && result.value.connected) void syncGarmin();
  return result;
});
const readinessStore = sharedStore<GarminReadinessData>(fetchGarminReadiness);
const activitiesStore = sharedStore<GarminActivityItem[]>(fetchGarminActivities);

/** Counts syncs that brought data, for screens that load something of their own. */
let syncs = 0;
let syncing: Promise<GarminPullResult> | null = null;
const syncListeners = new Set<() => void>();
const onSync = (listener: () => void) => {
  syncListeners.add(listener);
  return () => {
    syncListeners.delete(listener);
  };
};
function announce() {
  for (const listener of syncListeners) listener();
}

/**
 * Has Jim fetch new data with the user's personal key, then reloads what
 * shows it. Single-flight, and the server spaces requests out, so every
 * screen can ask.
 */
export function syncGarmin(forced = false): Promise<GarminPullResult> {
  syncing ??= pullGarminData(forced)
    .then(async (pull) => {
      const result = pull.ok ? pull.value.result : "failed";
      if (result === "pulled" || result === "signedOut") {
        // Asking for these again starts no second sync: this one is still running.
        await Promise.all([
          connectionStore.refresh(),
          readinessStore.refresh(),
          activitiesStore.refresh(),
        ]);
        syncs++;
      }
      return result;
    })
    .finally(() => {
      syncing = null;
      announce();
    });
  announce();
  return syncing;
}

/** How long the server makes a forced pull wait after the last one, and a little more. */
const FORCED_WAIT_MS = 16_000;

/**
 * After a switch changed: a pull already running asked with the old switches,
 * and the server may say it's too soon, so this waits for its own turn.
 */
export async function syncGarminAfterChange(): Promise<void> {
  await syncing;
  if ((await syncGarmin(true)) !== "skipped") return;
  await new Promise((resolve) => setTimeout(resolve, FORCED_WAIT_MS));
  await syncGarmin(true);
}

/** Whether Jim is asking Garmin for data right now. */
export function useGarminSyncing(): boolean {
  return useSyncExternalStore(
    onSync,
    () => syncing !== null,
    () => false,
  );
}

const loading = () => LOADING;
const idle = () => () => {};

function useStore<T>(store: ReturnType<typeof sharedStore<T>>, enabled = true): Load<T> {
  const state = useSyncExternalStore(enabled ? store.subscribe : idle, store.get, loading);
  return enabled ? state : LOADING;
}

export const refreshGarminConnection = connectionStore.refresh;
export const refreshGarminReadiness = readinessStore.refresh;
export const refreshGarminActivities = activitiesStore.refresh;

/** Optimistic local change after a switch, so the row doesn't wait on a refetch. */
export function patchGarminConnection(patch: Partial<GarminConnectionInfo>): void {
  connectionStore.patch((value) => ({ ...value, ...patch }));
}

/** Drops an activity from the shared list, or marks which workout it's on. */
export function patchGarminActivity(id: string, patch: Partial<GarminActivityItem> | null): void {
  activitiesStore.patch((items) =>
    patch === null
      ? items.filter((item) => item.id !== id)
      : items.map((item) => (item.id === id ? { ...item, ...patch } : item)),
  );
}

export function useGarminConnection(): Load<GarminConnectionInfo> {
  return useStore(connectionStore);
}

/** Every Garmin activity in Jim, newest first; empty until there are any. */
export function useGarminActivities(): readonly GarminActivityItem[] {
  const connection = useGarminConnection();
  const enabled = connection.status === "ready" && connection.value.hasActivities;
  const load = useStore(activitiesStore, enabled);
  return load.status === "ready" ? load.value : NO_ACTIVITIES;
}
const NO_ACTIVITIES: readonly GarminActivityItem[] = [];

export interface ReadinessToday extends GarminReadinessData {
  readiness: Readiness;
}

/**
 * Today's readiness, worked out here because only the phone knows which day
 * it is for the lifter. `off` while Garmin isn't connected or its Readiness
 * switch is off.
 */
export function useReadiness(): Load<ReadinessToday> | { status: "off" } {
  const connection = useGarminConnection();
  const today = useTodayKey();
  const on =
    connection.status === "ready" && connection.value.connected && connection.value.readiness;
  const load = useStore(readinessStore, on);
  return useMemo(() => {
    if (connection.status === "error") return connection;
    if (connection.status === "loading") return LOADING;
    if (!on) return { status: "off" };
    if (load.status !== "ready") return load;
    return {
      status: "ready",
      value: { ...load.value, readiness: readinessFor(load.value.days, today) },
    };
  }, [connection, on, load, today]);
}

/** A workout's heart rate, or what could be added to it. `enabled` holds the request back. */
export function useGarminWorkout(
  sessionId: string,
  enabled: boolean,
): { load: Load<GarminWorkoutData>; refresh: () => Promise<void> } {
  const [load, setLoad] = useState<Load<GarminWorkoutData>>(LOADING);
  const synced = useSyncExternalStore(
    onSync,
    () => syncs,
    () => 0,
  );
  const refresh = useCallback(async () => {
    const result = await fetchGarminWorkout(sessionId);
    setLoad((current) =>
      result.ok
        ? { status: "ready", value: result.value }
        : current.status === "ready"
          ? current
          : { status: "error", error: result.error },
    );
  }, [sessionId]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a sync that brought data loads it again.
  useEffect(() => {
    if (enabled) void refresh();
  }, [enabled, refresh, synced]);
  return { load, refresh };
}
