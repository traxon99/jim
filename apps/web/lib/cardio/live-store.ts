"use client";

import { type LiveCardio, liveElapsedMs } from "@jim/core";
import { useEffect, useState, useSyncExternalStore } from "react";

/**
 * The cardio being timed right now (issue #1040), one at a time. Like the set
 * timer it's ephemeral state of this phone: kept in localStorage so a reload
 * mid-run loses nothing, never synced. The last position is in here too, and
 * goes with it when the run is logged.
 */
const STORAGE_KEY = "jim:live-cardio";

/** A run left going longer than this was forgotten, and no longer holds the workout open. */
const FORGOTTEN_MS = 12 * 60 * 60 * 1000;

let current: LiveCardio | null | undefined;
const listeners = new Set<() => void>();

function read(): LiveCardio | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LiveCardio>;
    return typeof parsed.sessionId === "string" &&
      typeof parsed.startedAt === "number" &&
      Array.isArray(parsed.splits) &&
      Array.isArray(parsed.recent)
      ? (parsed as LiveCardio)
      : null;
  } catch {
    return null;
  }
}

export function getLiveCardio(): LiveCardio | null {
  if (typeof window === "undefined") return null;
  if (current === undefined) current = read();
  return current;
}

export function setLiveCardio(next: LiveCardio | null): void {
  current = next;
  try {
    if (next) window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    else window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Private mode etc.: it still runs for this page's life.
  }
  for (const listener of listeners) listener();
}

/** Applies a step to the one running; does nothing when none is. */
export function updateLiveCardio(step: (live: LiveCardio) => LiveCardio): void {
  const live = getLiveCardio();
  if (!live) return;
  const next = step(live);
  if (next !== live) setLiveCardio(next);
}

/** Drops it if it belongs to this workout, e.g. when the workout ends. */
export function clearLiveCardio(sessionId: string): void {
  if (getLiveCardio()?.sessionId === sessionId) setLiveCardio(null);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useLiveCardio(): LiveCardio | null {
  return useSyncExternalStore(subscribe, getLiveCardio, () => null);
}

/**
 * How this workout's cardio is showing, without re-rendering on every
 * position: full screen, a row being timed, or not at all.
 */
export function useLiveCardioMode(sessionId: string): "full" | "row" | null {
  return useSyncExternalStore(
    subscribe,
    () => {
      const live = getLiveCardio();
      if (!live || live.sessionId !== sessionId) return null;
      if (live.full) return "full";
      return live.stopped ? null : "row";
    },
    () => null,
  );
}

/** Moving time in ms, ticking while it runs and read fresh when the app comes back. */
export function useLiveElapsed(live: LiveCardio | null): number {
  const [now, setNow] = useState(() => Date.now());
  const running = live?.runningSince != null;
  useEffect(() => {
    if (!running) return;
    const tick = () => setNow(Date.now());
    tick();
    const interval = setInterval(tick, 250);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [running]);
  return live ? liveElapsedMs(live, Math.max(now, live.runningSince ?? 0)) : 0;
}

/**
 * When this workout's cardio last counts as activity: now while it runs, so a
 * long run is never taken for an idle workout (issue #648), else the pause.
 */
export function liveCardioActivity(sessionId: string, now: Date): Date | null {
  const live = getLiveCardio();
  if (!live || live.sessionId !== sessionId) return null;
  if (live.runningSince != null) {
    return now.getTime() - live.startedAt < FORGOTTEN_MS ? now : new Date(live.startedAt);
  }
  return live.pausedAt == null ? null : new Date(live.pausedAt);
}
