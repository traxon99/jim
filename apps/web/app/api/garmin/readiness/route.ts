import { unauthenticatedOrThrow } from "@/lib/api/route-helpers";
import { serviceDb } from "@/lib/db/user-scoped";
import { requireUserId } from "@/lib/strava/auth";
import { READINESS_WINDOW_DAYS } from "@jim/core";
import { garminDeviceName, getGarminConnection, listGarminDays } from "@jim/db";
import { NextResponse } from "next/server";

/**
 * The days readiness is worked out from (issue #966). The phone does the
 * working out, because only it knows which day it is for the lifter. Two
 * spare days cover the time zones either side of the server's.
 */
export async function GET() {
  try {
    const userId = await requireUserId();
    const db = serviceDb();
    const connection = await getGarminConnection(db, userId);
    const from = new Date(Date.now() - (READINESS_WINDOW_DAYS + 2) * 86_400_000);
    return NextResponse.json({
      deviceName: await garminDeviceName(db, userId),
      days: connection?.readiness
        ? await listGarminDays(db, userId, from.toISOString().slice(0, 10))
        : [],
    });
  } catch (error) {
    return unauthenticatedOrThrow(error);
  }
}
