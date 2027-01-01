import { REST_COMPLETE_ALERT, isRestComplete, remainingRestSeconds } from "@jim/core";
import * as Haptics from "expo-haptics";
import { useEffect, useState, useSyncExternalStore } from "react";
import { openStore } from "../db";
import { readSettings } from "../settings";
import { cancelAlert, scheduleAlert } from "./alerts";
import { createRestTimer } from "./rest-timer";

const REST_KEY = "restTimer";

/** This phone's one rest timer. */
export const restTimer = createRestTimer({
  load: async () => (await openStore()).readValue(REST_KEY),
  save: async (rest) => (await openStore()).writeValue(REST_KEY, rest),
  async schedule(endsAt) {
    const { pushRestTimer } = await readSettings(await openStore());
    if (pushRestTimer) await scheduleAlert("rest-complete", REST_COMPLETE_ALERT, endsAt);
    else await cancelAlert("rest-complete");
  },
  cancel: () => cancelAlert("rest-complete"),
});

/** A rest that ended while the app was away was already announced by its alert. */
const LATE_MS = 1500;

/** The last rest whose end was felt: the list stays mounted under Focus view, and one tap is enough. */
let feltEnd = 0;

/** Seconds left of the workout's rest, or null when it isn't resting. */
export function useRestRemaining(sessionId: string): number | null {
  const rest = useSyncExternalStore(restTimer.subscribe, restTimer.get);
  const endsAt = rest?.sessionId === sessionId ? rest.endsAt : null;
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    if (!endsAt) return;
    setNow(new Date());
    const interval = setInterval(() => {
      const tick = new Date();
      setNow(tick);
      if (!isRestComplete(endsAt, tick)) return;
      clearInterval(interval);
      if (tick.getTime() - endsAt.getTime() < LATE_MS && feltEnd !== endsAt.getTime()) {
        feltEnd = endsAt.getTime();
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
      }
    }, 250);
    return () => clearInterval(interval);
  }, [endsAt]);

  return endsAt && !isRestComplete(endsAt, now) ? remainingRestSeconds(endsAt, now) : null;
}
