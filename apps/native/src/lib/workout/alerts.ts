import type { WorkoutAlert } from "@jim/core";
import * as Notifications from "expo-notifications";

/** Each alert's fixed id: scheduling one again replaces it. */
export type AlertId = "rest-complete" | "workout-idle" | "workout-ended";

// With Jim open the rest bar already shows the rest ending, so that alert is
// only heard, and there's no need to ask whether you're still working out.
Notifications.setNotificationHandler({
  handleNotification: async ({ request }) => {
    const show = request.identifier === "workout-ended";
    return {
      shouldPlaySound: request.identifier !== "workout-idle",
      shouldShowBanner: show,
      shouldShowList: show,
      shouldSetBadge: false,
    };
  },
});

let asking: Promise<boolean> | null = null;

/** Whether alerts may be shown, asking the first time a workout needs one. */
async function allowed(): Promise<boolean> {
  asking ??= Notifications.getPermissionsAsync()
    .then((current) =>
      current.granted || !current.canAskAgain
        ? current
        : Notifications.requestPermissionsAsync({
            ios: { allowAlert: true, allowSound: true, allowBadge: false },
          }),
    )
    .then((result) => result.granted)
    .finally(() => {
      asking = null;
    });
  return asking;
}

/** Sets an alert for `at`, or clears it when that has passed. Works with no signal. */
export async function scheduleAlert(id: AlertId, alert: WorkoutAlert, at: Date): Promise<void> {
  if (at.getTime() <= Date.now() || !(await allowed())) return cancelAlert(id);
  await Notifications.scheduleNotificationAsync({
    identifier: id,
    content: { ...alert, sound: true },
    trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: at },
  });
}

/**
 * Clears an alert still to come, and takes a delivered one off the Lock
 * Screen. "Workout ended" stays there: it says why the workout is over.
 */
export async function cancelAlert(id: AlertId): Promise<void> {
  await Notifications.cancelScheduledNotificationAsync(id);
  if (id !== "workout-ended") await Notifications.dismissNotificationAsync(id);
}
