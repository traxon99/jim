"use client";

import { setLiveCardio, updateLiveCardio, useLiveCardio } from "@/lib/cardio/live-store";
import { db } from "@/lib/db/schema";
import { useWakeLock } from "@/lib/wake-lock";
import { addLiveFix } from "@jim/core";
import { useLiveQuery } from "dexie-react-hooks";
import { useEffect, useState } from "react";

/**
 * Measures the run under way (issue #1040), for the life of the shell so
 * changing tabs doesn't stop it. iOS gives a web app positions only while
 * it's on screen, so the screen is kept awake, and the watch is started again
 * each time the app comes back: iOS can leave the old one silent.
 */
export function LiveCardioEngine() {
  const live = useLiveCardio();
  const running = live?.runningSince != null;
  const measuring = running && live?.gps === "on";
  useWakeLock(running);

  // Its workout ended or went away (auto-end, another device, the exercise
  // removed or swapped): there's nothing left to log it to.
  const orphaned = useLiveQuery(async () => {
    if (!live) return false;
    const [session, item] = await Promise.all([
      db.sessions.get(live.sessionId),
      db.sessionExercises.get(live.sessionExerciseId),
    ]);
    return (
      !session ||
      session.endedAt != null ||
      session.deletedAt != null ||
      !item ||
      item.deletedAt != null ||
      item.exerciseId !== live.exerciseId
    );
  }, [live?.sessionId, live?.sessionExerciseId, live?.exerciseId]);
  useEffect(() => {
    if (orphaned) setLiveCardio(null);
  }, [orphaned]);

  const [returns, setReturns] = useState(0);
  useEffect(() => {
    if (!measuring) return;
    const onVisible = () => {
      if (document.visibilityState === "visible") setReturns((count) => count + 1);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [measuring]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: each return to the app starts a fresh watch.
  useEffect(() => {
    if (!measuring) return;
    if (!navigator.geolocation) {
      updateLiveCardio((state) => ({ ...state, gps: "denied" }));
      return;
    }
    const id = navigator.geolocation.watchPosition(
      ({ coords, timestamp }) => {
        const now = Date.now();
        // A browser whose position clock is off still gets its fix counted.
        const at = Math.abs(now - timestamp) < 60_000 ? timestamp : now;
        updateLiveCardio((state) =>
          addLiveFix(state, {
            at,
            lat: coords.latitude,
            lon: coords.longitude,
            accuracy: coords.accuracy,
          }),
        );
      },
      (error) => {
        // Losing the signal passes; being refused doesn't, so distance is typed instead.
        if (error.code === error.PERMISSION_DENIED) {
          updateLiveCardio((state) => ({ ...state, gps: "denied" }));
        }
      },
      { enableHighAccuracy: true, maximumAge: 0 },
    );
    return () => navigator.geolocation.clearWatch(id);
  }, [measuring, returns]);

  return null;
}
