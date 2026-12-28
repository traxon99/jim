"use client";

import { useSyncExternalStore } from "react";

// Which co-op group this phone's workout is in (issue #976). Kept on the
// phone only: the group lives on the server, and the link between it and a
// session is just "the workout that was running when you joined or started".

export interface ActiveCoop {
  code: string;
  /** Null between Invite and Start: the next workout to start claims it. */
  sessionId: string | null;
  /** The routine it was opened for, so the start sheet can reopen the same link. */
  routineId?: string | null;
}

const KEY = "jim.coop.v1";
const listeners = new Set<() => void>();
let cached: { raw: string | null; value: ActiveCoop | null } = { raw: null, value: null };

function read(): ActiveCoop | null {
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(KEY);
  } catch {
    return null;
  }
  if (raw === cached.raw) return cached.value;
  let value: ActiveCoop | null = null;
  try {
    const parsed = raw ? (JSON.parse(raw) as Partial<ActiveCoop>) : null;
    if (parsed && typeof parsed.code === "string") {
      value = {
        code: parsed.code,
        sessionId: typeof parsed.sessionId === "string" ? parsed.sessionId : null,
        routineId: typeof parsed.routineId === "string" ? parsed.routineId : null,
      };
    }
  } catch {
    value = null;
  }
  cached = { raw, value };
  return value;
}

export function getActiveCoop(): ActiveCoop | null {
  return typeof window === "undefined" ? null : read();
}

export function setActiveCoop(value: ActiveCoop | null) {
  try {
    if (value) window.localStorage.setItem(KEY, JSON.stringify(value));
    else window.localStorage.removeItem(KEY);
  } catch {
    // Private mode without storage: co-op just doesn't survive a reload.
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === KEY) listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

export function useActiveCoop(): ActiveCoop | null {
  return useSyncExternalStore(subscribe, getActiveCoop, () => null);
}

/** Whether this workout is the group's: its own, or an unclaimed one opened for its routine. */
export function coopBelongsTo(
  coop: ActiveCoop | null,
  sessionId: string,
  routineId: string | null,
): coop is ActiveCoop {
  if (!coop) return false;
  if (coop.sessionId === sessionId) return true;
  return coop.sessionId === null && (coop.routineId ?? null) === routineId;
}

/** Claims an unclaimed group for this workout (see coopBelongsTo). */
export function claimCoopFor(sessionId: string, routineId: string | null): ActiveCoop | null {
  const coop = getActiveCoop();
  if (!coopBelongsTo(coop, sessionId, routineId)) return null;
  if (coop.sessionId === sessionId) return coop;
  const claimed = { code: coop.code, sessionId, routineId: coop.routineId ?? null };
  setActiveCoop(claimed);
  return claimed;
}
