import { readJsonObject, unauthenticatedOrThrow } from "@/lib/api/route-helpers";
import { serviceDb } from "@/lib/db/user-scoped";
import { deleteRegistration } from "@/lib/garmin/client";
import { garminConfig } from "@/lib/garmin/config";
import { validGarminToken } from "@/lib/garmin/connection";
import { isPersonalConnection, personalSealKey } from "@/lib/garmin/personal";
import { parseGarminSettings } from "@/lib/garmin/settings";
import { requireUserId } from "@/lib/strava/auth";
import {
  deleteGarminData,
  garminConnections,
  garminDeviceName,
  getGarminConnection,
  listGarminActivities,
} from "@jim/db";
import { eq, sql } from "drizzle-orm";
import { NextResponse } from "next/server";

/**
 * The phone's view of the Garmin link (issue #966): whether Garmin is set up
 * on this server, whether the account is connected, and its switches. Never
 * carries a token.
 */
export async function GET() {
  try {
    const userId = await requireUserId();
    const db = serviceDb();
    const connection = await getGarminConnection(db, userId);
    return NextResponse.json({
      configured: garminConfig() !== null,
      keyAvailable: personalSealKey() !== null,
      viaKey: connection !== null && isPersonalConnection(connection.garminUserId),
      connected: connection !== null && connection.signedOutAt === null,
      signedOutAt: connection?.signedOutAt?.toISOString() ?? null,
      deviceName: await garminDeviceName(db, userId),
      // Data kept after a disconnect still shows, so the phone needs to know it's there.
      hasActivities: (await listGarminActivities(db, userId, { limit: 1 })).length > 0,
      lastDataAt: connection?.lastDataAt?.toISOString() ?? null,
      workoutHeartRate: connection?.workoutHeartRate ?? false,
      readiness: connection?.readiness ?? false,
      cardioKinds: connection?.cardioKinds ?? [],
      bodyweight: connection?.bodyweight ?? false,
      shareWithClaude: Boolean(connection?.claudeConsentAt),
    });
  } catch (error) {
    return unauthenticatedOrThrow(error);
  }
}

/** One or more of the page's switches. */
export async function PATCH(request: Request) {
  const settings = parseGarminSettings(await readJsonObject(request));
  if (!settings) return NextResponse.json({ error: "Unknown Garmin setting" }, { status: 400 });
  try {
    const userId = await requireUserId();
    // With a personal key (#972) nothing arrives by itself: a switch turned on
    // needs its history, so the next pull starts over.
    const { claudeConsentAt: _, ...data } = settings;
    const startOver = Object.keys(data).length > 0 ? { pulledAt: null, pullStartedAt: null } : {};
    const rows = await serviceDb()
      .update(garminConnections)
      .set({ ...settings, ...startOver })
      .where(eq(garminConnections.userId, userId))
      .returning({ userId: garminConnections.userId });
    if (rows.length === 0) {
      return NextResponse.json({ error: "Garmin isn't connected" }, { status: 404 });
    }
    return new NextResponse(null, { status: 204 });
  } catch (error) {
    return unauthenticatedOrThrow(error);
  }
}

/**
 * Disconnects: tells Garmin to end the link, then forgets the tokens. The row
 * goes even when Garmin can't be reached, so Jim never holds on to a token
 * the user asked it to forget. `?data=delete` also deletes what Garmin sent.
 */
export async function DELETE(request: Request) {
  try {
    const userId = await requireUserId();
    const deleteData = new URL(request.url).searchParams.get("data") === "delete";
    const db = serviceDb();
    const config = garminConfig();
    if (config) {
      try {
        const token = await validGarminToken(userId, config);
        if (token) await deleteRegistration(token);
      } catch (error) {
        console.error("[garmin] ending the registration failed:", error);
      }
    }
    await db.transaction(async (tx) => {
      // The weigh-ins it tombstones sync, so take the user's lock as a push would (#488).
      await tx.execute(sql`select pg_advisory_xact_lock_shared(hashtextextended(${userId}, 0))`);
      await tx.delete(garminConnections).where(eq(garminConnections.userId, userId));
      if (deleteData) await deleteGarminData(tx, userId);
    });
    return new NextResponse(null, { status: 204 });
  } catch (error) {
    return unauthenticatedOrThrow(error);
  }
}
