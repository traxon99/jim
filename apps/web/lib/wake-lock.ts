"use client";

import { useEffect } from "react";

interface WakeLockSentinelLike {
  release: () => Promise<void>;
  addEventListener: (type: "release", listener: () => void) => void;
}

interface NavigatorWithWakeLock {
  wakeLock: { request: (type: "screen") => Promise<WakeLockSentinelLike> };
}

function hasWakeLock(nav: Navigator): nav is Navigator & NavigatorWithWakeLock {
  return "wakeLock" in nav;
}

/**
 * Keeps the screen on until the returned function is called. Safari releases
 * the lock whenever the page is hidden, so a released lock is forgotten and
 * asked for again when the page comes back (#1040).
 */
export function holdWakeLock(nav: NavigatorWithWakeLock, page: Document): () => void {
  let sentinel: WakeLockSentinelLike | null = null;
  let cancelled = false;

  async function acquire() {
    try {
      const lock = await nav.wakeLock.request("screen");
      if (cancelled) {
        await lock.release();
        return;
      }
      sentinel = lock;
      lock.addEventListener("release", () => {
        if (sentinel === lock) sentinel = null;
      });
    } catch {
      // Denied (e.g. low battery mode) — logging still works, just without the lock.
    }
  }

  void acquire();

  function onVisibilityChange() {
    if (page.visibilityState === "visible" && !sentinel) void acquire();
  }
  page.addEventListener("visibilitychange", onVisibilityChange);

  return () => {
    cancelled = true;
    page.removeEventListener("visibilitychange", onVisibilityChange);
    void sentinel?.release();
  };
}

/**
 * Holds the Screen Wake Lock for as long as `active` is true
 * (docs/ARCHITECTURE.md §6) — an active logging session must never let the
 * screen sleep mid-set or mid-rest.
 */
export function useWakeLock(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    if (typeof navigator === "undefined" || !hasWakeLock(navigator)) return;
    return holdWakeLock(navigator, document);
  }, [active]);
}
