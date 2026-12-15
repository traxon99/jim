"use client";

import { isBootRevealed, subscribeBootRevealed } from "@/lib/boot/gate";
import { useEffect, useSyncExternalStore } from "react";
import { fetchFriendsHome } from "./client";
import type { FriendsHomePayload, FriendsPayload } from "./types";
import { getFriendsLoad, seedFriends, subscribeFriends } from "./use-friends";

export type FriendsHomeLoad =
  | { status: "loading" }
  | { status: "error"; error: string }
  | ({ status: "ready"; fetchedAt: number } & FriendsHomePayload);

const LOADING: FriendsHomeLoad = { status: "loading" };

/** Older than this when the tab is opened again, it refreshes behind what's shown. */
const STALE_MS = 15_000;

// One copy for the whole app, in memory only (ADR-017: nothing about a
// friend is written to IndexedDB or any other storage). It outlives the
// Friends tab's own components, so the app can fetch it before the tab is
// first opened and every later open shows it at once (#954).
let shared: FriendsHomeLoad = LOADING;
let inFlight: Promise<void> | null = null;
const listeners = new Set<() => void>();

function setShared(next: FriendsHomeLoad) {
  shared = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getFriendsHome(): FriendsHomeLoad {
  return shared;
}

/**
 * Fetches the Friends tab's data in one request. Calls made while one is in
 * flight share it. A failed refresh keeps what was already shown.
 */
export function refreshFriendsHome(): Promise<void> {
  inFlight ??= (async () => {
    try {
      const result = await fetchFriendsHome();
      if (result.ok) {
        setShared({ status: "ready", fetchedAt: Date.now(), ...result.value });
        seedFriends(result.value.friends);
      } else if (shared.status !== "ready") {
        setShared({ status: "error", error: result.error });
      }
    } finally {
      inFlight = null;
    }
  })();
  return inFlight;
}

function acceptedKey(friends: FriendsPayload["friends"]): string {
  return friends
    .filter((f) => f.status === "accepted")
    .map((f) => f.userId)
    .sort()
    .join(",");
}

/**
 * Accepting a request or unfriending elsewhere refreshes the friend list
 * (lib/friends/use-friends.ts); when the friends it holds change, the rings
 * and feed follow.
 */
function onFriendsChanged() {
  const friends = getFriendsLoad();
  if (shared.status !== "ready" || friends.status !== "ready") return;
  if (acceptedKey(friends.friends) !== acceptedKey(shared.friends.friends)) {
    void refreshFriendsHome();
  }
}

/** Refreshes only when there's nothing yet or what's there is stale. */
export function refreshFriendsHomeIfStale(): Promise<void> {
  if (shared.status === "ready" && Date.now() - shared.fetchedAt < STALE_MS) {
    return Promise.resolve();
  }
  return refreshFriendsHome();
}

/** Local edits (a reaction, a comment count, a dismissed suggestion) before the server answers. */
export function updateFriendsHome(update: (current: FriendsHomePayload) => FriendsHomePayload) {
  if (shared.status !== "ready") return;
  const { status, fetchedAt, ...payload } = shared;
  setShared({ status, fetchedAt, ...update(payload) });
}

/**
 * The Friends tab's data (week rings, feed, People you may know, the bell's
 * dot). Opening the tab shows what's already loaded and refreshes it if
 * stale; coming back to the app refreshes it while the tab is on screen.
 */
export function useFriendsHome(): FriendsHomeLoad {
  const load = useSyncExternalStore(subscribe, getFriendsHome, () => LOADING);

  useEffect(() => {
    void refreshFriendsHomeIfStale();
    function onVisible() {
      if (document.visibilityState === "visible") void refreshFriendsHomeIfStale();
    }
    document.addEventListener("visibilitychange", onVisible);
    const unsubscribe = subscribeFriends(onFriendsChanged);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      unsubscribe();
    };
  }, []);

  return load;
}

/** After the splash lifts, how long to leave the boot pulls alone before fetching. */
const PREFETCH_DELAY_MS = 2_000;

/**
 * Loads the Friends tab's data once the app has settled after launch, so the
 * first open of the tab already has it (#954). The tab's own components only
 * run their effects once it's shown (React's hidden Activity), which made
 * every first open wait on the network.
 */
export function usePrefetchFriendsHome(): void {
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let idle: number | undefined;
    const run = () => {
      if (navigator.onLine === false) return;
      void refreshFriendsHomeIfStale();
    };
    const schedule = () => {
      timer = setTimeout(() => {
        if (typeof window.requestIdleCallback === "function") {
          idle = window.requestIdleCallback(run, { timeout: 2_000 });
        } else {
          run();
        }
      }, PREFETCH_DELAY_MS);
    };
    let unsubscribe: (() => void) | undefined;
    if (isBootRevealed()) {
      schedule();
    } else {
      unsubscribe = subscribeBootRevealed(() => {
        if (!isBootRevealed() || timer !== undefined) return;
        schedule();
      });
    }
    return () => {
      unsubscribe?.();
      if (timer !== undefined) clearTimeout(timer);
      if (idle !== undefined) window.cancelIdleCallback?.(idle);
    };
  }, []);
}
