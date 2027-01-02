"use client";

import { db } from "@/lib/db/schema";
import { useNightBeforePlan } from "@/lib/programs/night-before";
import { cancelNightBeforePushes, scheduleNightBeforePushes } from "@/lib/pwa/push-client";
import { useLiveQuery } from "dexie-react-hooks";
import { useEffect, useRef } from "react";

/** The list the server last accepted, so a reload doesn't post it again. */
const PUSH_STORAGE_KEY = "jim:night-before-push";

function readStored(): string | null {
  try {
    return window.localStorage.getItem(PUSH_STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeStored(value: string | null): void {
  try {
    if (value === null) window.localStorage.removeItem(PUSH_STORAGE_KEY);
    else window.localStorage.setItem(PUSH_STORAGE_KEY, value);
  } catch {
    // Private mode etc.: the worst case is posting the same list again.
  }
}

/**
 * "Tomorrow's workout" (issue #1036), for the lifetime of the shell: whenever
 * the week's planned reminders change (a workout finished, a sick day, the
 * program or the time edited, a new day), the whole list goes to the
 * server, which pushes each one the evening before even with Jim closed.
 * Turning the switch off clears them. The plan reads the whole history, so
 * it only runs while the switch is on.
 */
export function NightBeforeWatcher() {
  const settings = useLiveQuery(async () => (await db.settings.get("me")) ?? null, []);
  if (settings === undefined) return null;
  return settings?.pushNightBefore === true ? <NightBeforeScheduler /> : <NightBeforeCleared />;
}

function NightBeforeScheduler() {
  const plan = useNightBeforePlan();
  const queue = useRef<Promise<void>>(Promise.resolve());
  const key =
    plan === undefined
      ? undefined
      : JSON.stringify(
          plan.reminders.map((r) => [r.forDay, r.remindAt.toISOString(), r.title, r.body]),
        );

  useEffect(() => {
    if (key === undefined || !plan) return;
    const reminders = plan.reminders;
    queue.current = queue.current
      .then(async () => {
        if (key === readStored()) return;
        const scheduled = await scheduleNightBeforePushes(
          reminders.map((r) => ({
            forDay: r.forDay,
            routineId: r.routine.id,
            remindAt: r.remindAt,
            title: r.title,
            body: r.body,
          })),
        ).catch(() => false);
        if (scheduled) writeStored(key);
      })
      .catch(() => {});
  }, [key, plan]);

  return null;
}

/** Switch off: drop whatever the server still has scheduled, once. */
function NightBeforeCleared() {
  useEffect(() => {
    if (readStored() === null) return;
    cancelNightBeforePushes()
      .then(() => writeStored(null))
      .catch(() => {});
  }, []);
  return null;
}
