"use client";

import { type CoopCheer, type CoopState, isFreshCoopEvent } from "@jim/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { claimCoopFor, coopBelongsTo, setActiveCoop, useActiveCoop } from "./active";
import { cheerCoop, leaveCoop, tickCoop } from "./client";
import type { CoopMember, CoopView } from "./types";

/** How often the workout screen trades summaries with the group. */
export const COOP_TICK_MS = 6000;

export type CoopEvent =
  | {
      kind: "pr";
      key: string;
      member: CoopMember;
      lift: string;
      weight: number | null;
      reps: number | null;
    }
  | { kind: "cheer"; key: string; member: CoopMember; emoji: string };

const SEEN_KEY = "jim.coop.seen";

function loadSeen(): Set<string> {
  try {
    return new Set(JSON.parse(window.sessionStorage.getItem(SEEN_KEY) ?? "[]") as string[]);
  } catch {
    return new Set();
  }
}

function saveSeen(seen: Set<string>) {
  try {
    window.sessionStorage.setItem(SEEN_KEY, JSON.stringify([...seen].slice(-200)));
  } catch {
    // no storage: a reload may show an event twice
  }
}

/** New friends' PRs and cheers to you, each once, oldest first. */
export function newCoopEvents(view: CoopView, seen: Set<string>, now: Date): CoopEvent[] {
  const events: CoopEvent[] = [];
  const byId = new Map(view.members.map((member) => [member.userId, member]));
  for (const member of view.members) {
    if (member.isMe || member.left) continue;
    for (const pr of member.state?.prs ?? []) {
      const key = `pr:${member.userId}:${pr.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (isFreshCoopEvent(pr.at, now)) {
        events.push({ kind: "pr", key, member, lift: pr.lift, weight: pr.weight, reps: pr.reps });
      }
    }
  }
  for (const cheer of view.cheers) {
    const key = `cheer:${cheer.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const member = byId.get(cheer.fromId);
    if (member && isFreshCoopEvent(cheer.at, now)) {
      events.push({ kind: "cheer", key, member, emoji: cheer.emoji });
    }
  }
  return events;
}

/**
 * The live side of a co-op workout (issue #976): while this workout is on
 * screen, posts its summary every few seconds (and right after a set) and
 * keeps everyone else's. Foreground only, like sync: a locked phone goes
 * quiet and its friends see it as away.
 */
export function useCoopLive(sessionId: string, routineId: string | null, state: CoopState | null) {
  const active = useActiveCoop();
  const code = coopBelongsTo(active, sessionId, routineId) ? active.code : null;
  const [view, setView] = useState<CoopView | null>(null);
  const [events, setEvents] = useState<CoopEvent[]>([]);
  const stateRef = useRef(state);
  stateRef.current = state;
  const seenRef = useRef<Set<string> | null>(null);
  const firstRef = useRef(true);
  const inFlight = useRef(false);

  useEffect(() => {
    if (code) claimCoopFor(sessionId, routineId);
  }, [code, sessionId, routineId]);

  const tick = useCallback(async () => {
    if (!code || inFlight.current || document.visibilityState !== "visible") return;
    inFlight.current = true;
    try {
      const body: { sessionId?: string; state?: CoopState } = {};
      if (stateRef.current) body.state = stateRef.current;
      if (firstRef.current) body.sessionId = sessionId;
      const result = await tickCoop(code, body);
      if (!result.ok) return;
      firstRef.current = false;
      // Each PR and cheer shows once per app run, and only while fresh.
      const now = new Date();
      if (!seenRef.current) seenRef.current = loadSeen();
      const fresh = newCoopEvents(result.value, seenRef.current, now);
      saveSeen(seenRef.current);
      setView(result.value);
      // At most a few waiting: a burst of cheers shouldn't hold capsules for a minute.
      if (fresh.length > 0) setEvents((queue) => [...queue, ...fresh].slice(-3));
      // Finished and told the group: this phone's part is over.
      if (body.state?.finished) setActiveCoop(null);
    } finally {
      inFlight.current = false;
    }
  }, [code, sessionId]);

  useEffect(() => {
    if (!code) {
      setView(null);
      return;
    }
    void tick();
    const interval = window.setInterval(() => void tick(), COOP_TICK_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") void tick();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [code, tick]);

  // A logged set reaches the group right away, not on the next tick.
  const setsDone = state?.setsDone ?? 0;
  const finished = state?.finished ?? false;
  // biome-ignore lint/correctness/useExhaustiveDependencies: the count and finish are what trigger it.
  useEffect(() => {
    if (!code) return;
    const timer = window.setTimeout(() => void tick(), 400);
    return () => window.clearTimeout(timer);
  }, [setsDone, finished]);

  const cheer = useCallback(
    async (to: string, emoji: CoopCheer) => (code ? cheerCoop(code, to, emoji) : null),
    [code],
  );

  const leave = useCallback(async () => {
    if (!code) return;
    setActiveCoop(null);
    setView(null);
    await leaveCoop(code);
  }, [code]);

  const dismissEvent = useCallback(() => setEvents((queue) => queue.slice(1)), []);

  return { code, view, event: events[0] ?? null, dismissEvent, cheer, leave };
}
