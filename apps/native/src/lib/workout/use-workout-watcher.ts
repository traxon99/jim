import {
  IDLE_WORKOUT_ALERT,
  autoEndAt,
  autoEndIdleWorkouts,
  autoEndWorkoutMinutes,
  idleReminderAt,
  ownActiveWorkouts,
  workoutEndedAlert,
} from "@jim/core";
import { useEffect } from "react";
import { AppState } from "react-native";
import { useLive } from "../db/use-live";
import { drainExtensionInbox } from "../extensions";
import { SETTINGS_TOPIC, readSettings } from "../settings";
import { syncNow } from "../sync";
import { cancelAlert, scheduleAlert } from "./alerts";
import { restTimer } from "./rest";
import { openWorkoutStore, workoutStore } from "./store";

const CHECK_INTERVAL_MS = 60_000;

/** Ends this phone's workouts left idle past the auto-end setting (issue #648). */
async function endIdleWorkouts(): Promise<void> {
  // A set logged from the Lock Screen counts as activity.
  await drainExtensionInbox();
  const store = await openWorkoutStore();
  const minutes = autoEndWorkoutMinutes(await store.settings());
  const ended = await autoEndIdleWorkouts(store, await store.deviceId(), minutes);
  if (ended > 0) await syncNow();
}

/**
 * Idle workouts and stray rests, whichever tab is open. Each set logged moves
 * both alerts; iOS delivers them with Jim closed. The workout itself is ended
 * by the phone that owns it (ADR-007), the next time Jim runs.
 */
export function useWorkoutWatcher(): void {
  const state = useLive(
    ["sessions", "sessionExercises", "sets", SETTINGS_TOPIC],
    async (database) => {
      const store = workoutStore(database);
      const [sessions, own, settings] = await Promise.all([
        store.all("sessions"),
        store.deviceId().then((id) => ownActiveWorkouts(store, id)),
        readSettings(database),
      ]);
      const latest = Math.max(...own.map((workout) => workout.lastActivityAt.getTime()));
      return {
        active: sessions.filter((s) => !s.endedAt && !s.deletedAt).map((s) => s.id),
        lastActivity: own.length > 0 && settings.pushWorkoutReminders ? latest : null,
        minutes: autoEndWorkoutMinutes(settings),
      };
    },
  );

  const lastActivity = state?.lastActivity;
  const minutes = state?.minutes ?? null;
  useEffect(() => {
    if (lastActivity === undefined) return;
    const at = lastActivity === null ? null : new Date(lastActivity);
    const endsAt = at && autoEndAt(at, minutes);
    const alerts = [
      at
        ? scheduleAlert("workout-idle", IDLE_WORKOUT_ALERT, idleReminderAt(at))
        : cancelAlert("workout-idle"),
      endsAt && minutes !== null
        ? scheduleAlert("workout-ended", workoutEndedAlert(minutes), endsAt)
        : cancelAlert("workout-ended"),
    ];
    Promise.all(alerts).catch((error: unknown) => console.error("[idle] alerts failed:", error));
  }, [lastActivity, minutes]);

  // A workout finished or cancelled elsewhere takes its rest with it.
  const active = state?.active;
  useEffect(() => {
    const rest = restTimer.get();
    if (active && rest && !active.includes(rest.sessionId)) restTimer.skip();
  }, [active]);

  useEffect(() => {
    let running = false;
    const check = () => {
      if (running || AppState.currentState !== "active") return;
      running = true;
      endIdleWorkouts()
        .catch((error: unknown) => console.error("[idle] auto-end failed:", error))
        .finally(() => {
          running = false;
        });
    };
    check();
    const interval = setInterval(check, CHECK_INTERVAL_MS);
    const subscription = AppState.addEventListener("change", check);
    return () => {
      clearInterval(interval);
      subscription.remove();
      // Signed out: nothing of this account's may still go off.
      restTimer.skip();
      void cancelAlert("workout-idle");
      void cancelAlert("workout-ended");
    };
  }, []);
}
