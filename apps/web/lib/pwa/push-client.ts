import {
  NOTIFICATION_BADGE_URL,
  NOTIFICATION_ICON_URL,
  PUSH_NOTIFICATIONS_STORAGE_KEY,
  type PushMessage,
  type PushSupport,
  VAPID_PUBLIC_KEY,
  detectPushSupport,
  urlBase64ToUint8Array,
} from "@/lib/pwa/notifications";

// Browser-only helpers for the Web Push subscription lifecycle. The server
// side lives in app/api/push/subscription/route.ts (storage),
// scripts/send-release-push.ts (release pushes) and app/api/push/rest-timer
// (rest timer pushes).

export function currentPushSupport(): PushSupport {
  if (typeof window === "undefined") return "unsupported";
  return detectPushSupport({
    hasServiceWorker: "serviceWorker" in navigator,
    hasPushManager: "PushManager" in window,
    hasNotification: "Notification" in window,
    userAgent: navigator.userAgent,
    maxTouchPoints: navigator.maxTouchPoints ?? 0,
    standalone:
      window.matchMedia?.("(display-mode: standalone)").matches ||
      (navigator as Navigator & { standalone?: boolean }).standalone === true,
  });
}

async function saveOnServer(subscription: PushSubscription): Promise<void> {
  const response = await fetch("/api/push/subscription", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(subscription.toJSON()),
  });
  if (!response.ok) throw new Error(`Saving the push subscription failed (${response.status})`);
}

async function forgetOnServer(endpoint: string): Promise<void> {
  const response = await fetch("/api/push/subscription", {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ endpoint }),
  });
  if (!response.ok) throw new Error(`Removing the push subscription failed (${response.status})`);
}

/** Subscribes this browser (the caller has already obtained permission) and registers it with the server. */
export async function subscribeToPush(registration: ServiceWorkerRegistration): Promise<void> {
  const subscription =
    (await registration.pushManager.getSubscription()) ??
    (await registration.pushManager.subscribe({
      // Required by Chrome and Safari: every push must show a notification.
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY),
    }));
  await saveOnServer(subscription);
}

export async function unsubscribeFromPush(registration: ServiceWorkerRegistration): Promise<void> {
  const subscription = await registration.pushManager.getSubscription();
  if (!subscription) return;
  const { endpoint } = subscription;
  await subscription.unsubscribe();
  await forgetOnServer(endpoint);
}

/**
 * Shows a notification straight from the page through the already-registered
 * service worker — no network round trip, no VAPID, not the `push` event —
 * the fallback for the rest timer's end when scheduleRestCompletePush
 * couldn't hand it to the server (see lib/sessions/use-rest-timer.ts). It
 * only fires once the page is running again, so on a backgrounded phone it's
 * late by however long Jim stayed in the background.
 * `showNotification` still surfaces as a system notification even when Jim
 * isn't the focused tab, unlike an in-page toast. Silently no-ops wherever
 * the release push also would: no service worker (dev — see
 * register-service-worker.tsx), or notification permission not already
 * granted. Never prompts — permission is only ever requested from the
 * Settings toggle.
 */
export async function showLocalNotification(message: PushMessage): Promise<void> {
  if (process.env.NODE_ENV !== "production") return;
  if (!("serviceWorker" in navigator) || typeof Notification === "undefined") return;
  if (Notification.permission !== "granted") return;

  const registration = await navigator.serviceWorker.ready;
  await registration.showNotification(message.title, {
    body: message.body,
    icon: NOTIFICATION_ICON_URL,
    badge: NOTIFICATION_BADGE_URL,
    tag: message.tag,
    data: { url: message.url },
  });
}

/**
 * Runs on every app load. Re-posts an existing subscription so the server's
 * copy can't silently go stale (a push service can rotate it, or the user
 * may now be signed in to a different account), and carries a pre-Web-Push
 * opt-in (the old localStorage flag) over to a real subscription so nobody
 * who'd turned alerts on has to do it again.
 */
export async function syncPushSubscription(registration: ServiceWorkerRegistration): Promise<void> {
  if (currentPushSupport() !== "supported" || !VAPID_PUBLIC_KEY) return;
  if (Notification.permission !== "granted") return;

  const existing = await registration.pushManager.getSubscription();
  if (existing) {
    await saveOnServer(existing);
    return;
  }

  let legacyOptIn = false;
  try {
    legacyOptIn = window.localStorage.getItem(PUSH_NOTIFICATIONS_STORAGE_KEY) === "true";
  } catch {
    // Storage unavailable: nothing to migrate.
  }
  if (!legacyOptIn) return;
  await subscribeToPush(registration);
  try {
    window.localStorage.removeItem(PUSH_NOTIFICATIONS_STORAGE_KEY);
  } catch {
    // Harmless: next load just finds the subscription and takes the branch above.
  }
}

/**
 * Asks the server to push "Rest complete" to this device at `endsAt`
 * (docs/DECISIONS.md ADR-014), so it arrives on time even while iOS has
 * Jim's page suspended. Resolves true only when the push is actually
 * scheduled; on false the caller shows its own local notification instead.
 * Never prompts for permission.
 */
export async function scheduleRestCompletePush(endsAt: Date): Promise<boolean> {
  if (process.env.NODE_ENV !== "production") return false;
  if (currentPushSupport() !== "supported" || !VAPID_PUBLIC_KEY) return false;
  if (Notification.permission !== "granted") return false;

  // getRegistration, not `ready`: `ready` never settles without a worker.
  const registration = await navigator.serviceWorker.getRegistration();
  const subscription = await registration?.pushManager.getSubscription();
  if (!subscription) return false;

  const response = await fetch("/api/push/rest-timer", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ endsAt: endsAt.toISOString(), endpoint: subscription.endpoint }),
  });
  return response.ok;
}

/** Cancels a push scheduled by scheduleRestCompletePush (rest skipped, workout over). */
export async function cancelRestCompletePush(): Promise<void> {
  const response = await fetch("/api/push/rest-timer", { method: "DELETE", keepalive: true });
  if (!response.ok) throw new Error(`Cancelling the rest timer push failed (${response.status})`);
}

/**
 * Hands the active workout's last activity to the server, which pushes
 * "Still working out?" 10 minutes later and "Workout ended" at the auto-end
 * time (issue #648, app/api/push/workout-idle). Resolves false when this
 * device can't receive pushes; the phone still ends the workout itself.
 */
export async function scheduleWorkoutIdlePush(input: {
  sessionId: string;
  lastActivityAt: Date;
  autoEndMinutes: number | null;
}): Promise<boolean> {
  if (process.env.NODE_ENV !== "production") return false;
  if (currentPushSupport() !== "supported" || !VAPID_PUBLIC_KEY) return false;
  if (Notification.permission !== "granted") return false;

  const registration = await navigator.serviceWorker.getRegistration();
  const subscription = await registration?.pushManager.getSubscription();
  if (!subscription) return false;

  const response = await fetch("/api/push/workout-idle", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      sessionId: input.sessionId,
      lastActivityAt: input.lastActivityAt.toISOString(),
      autoEndMinutes: input.autoEndMinutes,
      endpoint: subscription.endpoint,
    }),
  });
  return response.ok;
}

/** Cancels the pushes scheduled by scheduleWorkoutIdlePush (the workout is over). */
export async function cancelWorkoutIdlePush(): Promise<void> {
  const response = await fetch("/api/push/workout-idle", { method: "DELETE", keepalive: true });
  if (!response.ok) throw new Error(`Cancelling the workout idle push failed (${response.status})`);
}

/**
 * Hands the week's "Tomorrow's workout" reminders to the server (issue
 * #1036), replacing whatever it held; an empty list clears them. Resolves
 * false when this device can't receive pushes.
 */
export async function scheduleNightBeforePushes(
  reminders: readonly {
    forDay: string;
    routineId: string | null;
    remindAt: Date;
    title: string;
    body: string;
  }[],
): Promise<boolean> {
  if (process.env.NODE_ENV !== "production") return false;
  if (currentPushSupport() !== "supported" || !VAPID_PUBLIC_KEY) return false;
  if (Notification.permission !== "granted") return false;

  const registration = await navigator.serviceWorker.getRegistration();
  const subscription = await registration?.pushManager.getSubscription();
  if (!subscription) return false;

  const response = await fetch("/api/push/night-before", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      endpoint: subscription.endpoint,
      reminders: reminders.map((reminder) => ({
        forDay: reminder.forDay,
        routineId: reminder.routineId,
        remindAt: reminder.remindAt.toISOString(),
        title: reminder.title,
        body: reminder.body,
      })),
    }),
  });
  return response.ok;
}

/** Clears every reminder scheduled by scheduleNightBeforePushes (the switch went off). */
export async function cancelNightBeforePushes(): Promise<void> {
  const response = await fetch("/api/push/night-before", { method: "DELETE", keepalive: true });
  if (!response.ok) throw new Error(`Cancelling night-before pushes failed (${response.status})`);
}
