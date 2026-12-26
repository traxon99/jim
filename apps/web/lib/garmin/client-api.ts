import { type Result, apiRequest } from "@/lib/api/client";
import type { GarminCardioKind, GarminDay, GarminSample } from "@jim/core";
import type { GarminActivitySummary } from "@jim/db";

// The phone's calls to the Garmin routes (issue #966). Like Strava and
// friends, this is server data: online-only, never written to IndexedDB, so
// each call can fail offline and says so.

export interface GarminConnectionInfo {
  /** False when this server has no Garmin credentials. */
  configured: boolean;
  /** Whether this server can keep a personal API key (#972). */
  keyAvailable: boolean;
  /** Connected with a personal API key: Jim has to ask Garmin for data. */
  viaKey: boolean;
  connected: boolean;
  /** When Garmin ended a link that was working, so it needs signing in to again. */
  signedOutAt: string | null;
  deviceName: string | null;
  /** Whether Jim holds any Garmin activity, connected or not. */
  hasActivities: boolean;
  lastDataAt: string | null;
  workoutHeartRate: boolean;
  readiness: boolean;
  cardioKinds: GarminCardioKind[];
  bodyweight: boolean;
  shareWithClaude: boolean;
}

export type GarminSwitches = Partial<
  Pick<
    GarminConnectionInfo,
    "workoutHeartRate" | "readiness" | "cardioKinds" | "bodyweight" | "shareWithClaude"
  >
>;

export type GarminActivityItem = GarminActivitySummary;
export type GarminActivityFull = GarminActivitySummary & { samples: GarminSample[] | null };

export interface GarminReadinessData {
  deviceName: string | null;
  days: GarminDay[];
}

export interface GarminWorkoutData {
  activity: GarminActivityFull | null;
  /** Activities from around the workout to pick from when none matched. */
  candidates: GarminActivityItem[];
}

type Wire<T> = Omit<T, "startedAt"> & { startedAt: string };

function revive<T extends { startedAt: Date }>(item: Wire<T>): T {
  return { ...item, startedAt: new Date(item.startedAt) } as unknown as T;
}

/** A write that answers with no body. */
async function send(
  path: string,
  method: "PATCH" | "DELETE",
  body: unknown,
  fallbackError: string,
): Promise<Result<null>> {
  try {
    const response = await fetch(path, {
      method,
      headers: body === undefined ? undefined : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return response.ok ? { ok: true, value: null } : { ok: false, error: fallbackError };
  } catch {
    return { ok: false, error: "No connection. Try again once you're back online." };
  }
}

export function fetchGarminConnection() {
  return apiRequest<GarminConnectionInfo>(
    "/api/garmin/connection",
    undefined,
    "Couldn't load Garmin Connect",
    fetch,
  );
}

export function connectGarminKey(key: string) {
  return apiRequest<{ connected: true }>(
    "/api/garmin/key",
    { method: "POST", body: JSON.stringify({ key }) },
    "Couldn't connect Garmin. Try again.",
    fetch,
  );
}

export type GarminPullResult = "pulled" | "skipped" | "signedOut" | "failed";

/** Past the route's own 60 seconds. A request iOS never settles would block every later pull (#684). */
const PULL_TIMEOUT_MS = 65_000;

/** Has Jim ask Garmin for new data. "skipped" when it asked moments ago. */
export function pullGarminData(forced: boolean) {
  return apiRequest<{ result: GarminPullResult }>(
    "/api/garmin/pull",
    {
      method: "POST",
      body: JSON.stringify({ forced }),
      signal:
        typeof AbortSignal.timeout === "function"
          ? AbortSignal.timeout(PULL_TIMEOUT_MS)
          : undefined,
    },
    "Couldn't refresh",
    fetch,
  );
}

export function saveGarminSwitches(switches: GarminSwitches) {
  return send("/api/garmin/connection", "PATCH", switches, "Couldn't save. Try again.");
}

export function disconnectGarmin(deleteData: boolean) {
  return send(
    `/api/garmin/connection${deleteData ? "?data=delete" : ""}`,
    "DELETE",
    undefined,
    "Couldn't disconnect. Try again.",
  );
}

export function fetchGarminReadiness() {
  return apiRequest<GarminReadinessData>(
    "/api/garmin/readiness",
    undefined,
    "Couldn't load readiness",
    fetch,
  );
}

/** More pages than anyone's Garmin history fills; a stop, not a limit to design around. */
const MAX_PAGES = 20;

/** Every activity in Jim, newest first. */
export async function fetchGarminActivities(): Promise<Result<GarminActivityItem[]>> {
  const all: GarminActivityItem[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const before = all.at(-1)?.startedAt.toISOString();
    const result = await apiRequest<{
      activities: Wire<GarminActivityItem>[];
      hasMore: boolean;
    }>(
      `/api/garmin/activities${before ? `?before=${encodeURIComponent(before)}` : ""}`,
      undefined,
      "Couldn't load Garmin activities",
      fetch,
    );
    if (!result.ok) return result;
    all.push(...result.value.activities.map((item) => revive<GarminActivityItem>(item)));
    if (!result.value.hasMore) break;
  }
  return { ok: true, value: all };
}

export async function fetchGarminActivity(id: string): Promise<Result<GarminActivityFull>> {
  const result = await apiRequest<{ activity: Wire<GarminActivityFull> }>(
    `/api/garmin/activities/${id}`,
    undefined,
    "Couldn't load this activity",
    fetch,
  );
  return result.ok
    ? { ok: true, value: revive<GarminActivityFull>(result.value.activity) }
    : result;
}

export async function fetchGarminWorkout(sessionId: string): Promise<Result<GarminWorkoutData>> {
  const result = await apiRequest<{
    activity: Wire<GarminActivityFull> | null;
    candidates: Wire<GarminActivityItem>[];
  }>(`/api/garmin/workout/${sessionId}`, undefined, "Couldn't load heart rate", fetch);
  if (!result.ok) return result;
  const { activity, candidates } = result.value;
  return {
    ok: true,
    value: {
      activity: activity && revive<GarminActivityFull>(activity),
      candidates: candidates.map((item) => revive<GarminActivityItem>(item)),
    },
  };
}

/** Puts an activity on a workout, or takes it off (`null`). */
export function setGarminActivitySession(activityId: string, sessionId: string | null) {
  return send(
    `/api/garmin/activities/${activityId}`,
    "PATCH",
    { sessionId },
    sessionId ? "Couldn't add heart rate. Try again." : "Couldn't remove heart rate. Try again.",
  );
}

export function removeGarminActivityFromJim(activityId: string) {
  return send(
    `/api/garmin/activities/${activityId}`,
    "DELETE",
    undefined,
    "Couldn't remove it. Try again.",
  );
}
