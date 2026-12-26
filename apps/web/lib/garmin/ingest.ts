import { createHash } from "node:crypto";
import { serviceDb, withVerifiedUserDb } from "@/lib/db/user-scoped";
import {
  GARMIN_DEVICE_ID,
  type GarminDayPatch,
  type GarminWeighIn,
  convertMeasurement,
  dayKey,
  isValidTimeZone,
  parseGarminActivity,
  parseGarminDaily,
  parseGarminHrv,
  parseGarminSleep,
  parseGarminStress,
  parseGarminWeighIn,
} from "@jim/core";
import {
  bodyMeasurements,
  garminActivities,
  garminConnections,
  garminDays,
  matchGarminActivities,
  users,
} from "@jim/db";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { fetchCallback, isGarminCallback } from "./client";
import { markGarminSignedOut } from "./connection";

/** The summary types Jim listens to, by the list key Garmin sends them under. */
const ACTIVITY_LISTS = ["activities", "activityDetails", "manuallyUpdatedActivities"] as const;
const DAY_PARSERS: Record<string, (raw: unknown) => GarminDayPatch | null> = {
  sleeps: parseGarminSleep,
  hrv: parseGarminHrv,
  dailies: parseGarminDaily,
  stressDetails: parseGarminStress,
};
const LISTS: readonly string[] = [...ACTIVITY_LISTS, ...Object.keys(DAY_PARSERS), "bodyComps"];

type Connection = typeof garminConnections.$inferSelect;

export interface GarminPull {
  list: string;
  garminUserId: string;
  url: string;
}

export interface GarminIngest {
  /** Jim users who got data. */
  userIds: string[];
  /** Pings: data to fetch from Garmin once it has its answer. */
  pulls: GarminPull[];
}

function listOf(body: Record<string, unknown>, key: string): Record<string, unknown>[] {
  const list = body[key];
  if (!Array.isArray(list)) return [];
  return list.filter(
    (item): item is Record<string, unknown> => typeof item === "object" && item !== null,
  );
}

/**
 * Stores one notification from Garmin (issue #966): every summary type it
 * carries, for every connected user it names, keeping only what each user
 * switched on. Safe to repeat, since Garmin re-sends until it gets a 200 and
 * sends a fuller copy of the same day or activity after each sync.
 */
export async function ingestGarmin(body: Record<string, unknown>): Promise<GarminIngest> {
  const signedOut = listOf(body, "deregistrations").flatMap((item) =>
    typeof item.userId === "string" ? [item.userId] : [],
  );
  if (signedOut.length > 0) await markGarminSignedOut(signedOut);

  const byUser = new Map<string, { list: string; item: Record<string, unknown> }[]>();
  const pulls: GarminPull[] = [];
  for (const list of LISTS) {
    for (const item of listOf(body, list)) {
      const garminUserId = item.userId;
      if (typeof garminUserId !== "string") continue;
      if (item.callbackURL !== undefined) {
        if (isGarminCallback(item.callbackURL)) {
          pulls.push({ list, garminUserId, url: item.callbackURL });
        }
        continue;
      }
      const entries = byUser.get(garminUserId) ?? [];
      entries.push({ list, item });
      byUser.set(garminUserId, entries);
    }
  }
  const garminUserIds = [...new Set([...byUser.keys(), ...pulls.map((p) => p.garminUserId)])];
  if (garminUserIds.length === 0) return { userIds: [], pulls: [] };
  const connections = await serviceDb()
    .select()
    .from(garminConnections)
    .where(
      and(
        inArray(garminConnections.garminUserId, garminUserIds),
        isNull(garminConnections.signedOutAt),
      ),
    );
  const known = new Set(connections.map((connection) => connection.garminUserId));
  for (const connection of connections) {
    const entries = byUser.get(connection.garminUserId);
    if (entries) await ingestFor(connection, entries);
  }
  return {
    userIds: connections.map((connection) => connection.userId),
    pulls: pulls.filter((pull) => known.has(pull.garminUserId)),
  };
}

/** Fetches what pings pointed at, then stores it like a push. */
export async function pullGarmin(pulls: readonly GarminPull[]): Promise<void> {
  for (const pull of pulls) {
    try {
      const items = await fetchCallback(pull.url);
      await ingestGarmin({
        [pull.list]: items.flatMap((item) =>
          typeof item === "object" && item !== null
            ? // The address was for one account; its items can't name another.
              [{ ...item, userId: pull.garminUserId, callbackURL: undefined }]
            : [],
        ),
      });
    } catch (error) {
      console.error("[garmin] fetching a notification's data failed:", error);
    }
  }
}

/** Stores one user's items, from a push or a pull (#972), keeping what they switched on. */
export async function ingestFor(
  connection: Connection,
  entries: readonly { list: string; item: Record<string, unknown> }[],
): Promise<void> {
  const { userId } = connection;
  let activities = false;
  const weighIns: GarminWeighIn[] = [];
  for (const { list, item } of entries) {
    const parseDay = DAY_PARSERS[list];
    if (parseDay) {
      const patch = connection.readiness ? parseDay(item) : null;
      if (patch) await saveDay(userId, patch);
    } else if (list === "bodyComps") {
      const weighIn = connection.bodyweight ? parseGarminWeighIn(item) : null;
      if (weighIn) weighIns.push(weighIn);
    } else if (await saveActivity(connection, item)) {
      activities = true;
    }
  }
  if (activities) await matchGarminActivities(serviceDb(), userId);
  if (weighIns.length > 0) await saveWeighIns(userId, weighIns);
  await serviceDb()
    .update(garminConnections)
    .set({ lastDataAt: new Date() })
    .where(eq(garminConnections.userId, userId));
}

async function saveActivity(connection: Connection, raw: unknown): Promise<boolean> {
  const activity = parseGarminActivity(raw);
  if (!activity) return false;
  const wanted =
    activity.kind === "strength" || activity.kind === "gym"
      ? connection.workoutHeartRate
      : connection.cardioKinds.includes(activity.kind);
  if (!wanted) return false;
  const { activityId, samples, deviceName, ...summary } = activity;
  // Not every message names the device or carries samples, and they arrive in
  // any order, so what's missing never clears what's there.
  const set = {
    ...summary,
    ...(deviceName ? { deviceName } : {}),
    ...(samples ? { samples } : {}),
  };
  await serviceDb()
    .insert(garminActivities)
    .values({ userId: connection.userId, activityId, samples, deviceName, ...summary })
    .onConflictDoUpdate({
      target: [garminActivities.userId, garminActivities.activityId],
      set,
      setWhere: isNull(garminActivities.removedAt),
    });
  return true;
}

async function saveDay(userId: string, { day, ...values }: GarminDayPatch): Promise<void> {
  await serviceDb()
    .insert(garminDays)
    .values({ userId, day, ...values })
    .onConflictDoUpdate({
      target: [garminDays.userId, garminDays.day],
      set: {
        ...values,
        updatedAt: new Date(),
        ...(values.bodyBattery !== undefined
          ? { bodyBattery: sql`greatest(${garminDays.bodyBattery}, excluded.body_battery)` }
          : {}),
      },
    });
}

/** The same id for the same weigh-in, so a re-sent one is never added twice or brought back once deleted. */
function weighInId(userId: string, summaryId: string): string {
  const hex = createHash("sha256").update(`garmin:${userId}:${summaryId}`).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/**
 * Weigh-ins become bodyweight entries, one per day like the phone's. A day
 * the user already logged themselves keeps their entry; a later weigh-in on
 * a Garmin day replaces the earlier one.
 */
async function saveWeighIns(userId: string, weighIns: readonly GarminWeighIn[]): Promise<void> {
  await withVerifiedUserDb(userId, async (tx) => {
    const [user] = await tx
      .select({ units: users.units, timeZone: users.timeZone })
      .from(users)
      .where(eq(users.id, userId));
    if (!user) return;
    const zone = user.timeZone && isValidTimeZone(user.timeZone) ? user.timeZone : "UTC";
    const rows = await tx
      .select()
      .from(bodyMeasurements)
      .where(eq(bodyMeasurements.kind, "bodyweight"));
    const ordered = [...weighIns].sort((a, b) => a.measuredAt.getTime() - b.measuredAt.getTime());
    for (const weighIn of ordered) {
      const id = weighInId(userId, weighIn.summaryId);
      if (rows.some((row) => row.id === id)) continue;
      const weight = convertMeasurement(weighIn.kilograms, "kg", user.units);
      if (weight === null) continue;
      const day = dayKey(weighIn.measuredAt, zone);
      const sameDay = rows.find((row) => !row.deletedAt && dayKey(row.measuredAt, zone) === day);
      const now = new Date();
      if (sameDay) {
        if (
          sameDay.deviceId !== GARMIN_DEVICE_ID ||
          sameDay.measuredAt.getTime() >= weighIn.measuredAt.getTime()
        ) {
          continue;
        }
        await tx
          .update(bodyMeasurements)
          .set({ deletedAt: now, updatedAt: now, serverSeq: sql`nextval('sync_seq')` })
          .where(eq(bodyMeasurements.id, sameDay.id));
        sameDay.deletedAt = now;
      }
      const [added] = await tx
        .insert(bodyMeasurements)
        .values({
          id,
          userId,
          kind: "bodyweight",
          value: weight.toFixed(2),
          unit: user.units,
          measuredAt: weighIn.measuredAt,
          updatedAt: now,
          deviceId: GARMIN_DEVICE_ID,
        })
        .onConflictDoNothing()
        .returning();
      if (added) rows.push(added);
    }
  });
}
