import { unauthenticatedOrThrow } from "@/lib/api/route-helpers";
import { serviceDb } from "@/lib/db/user-scoped";
import { requireUserId } from "@/lib/strava/auth";
import { listGarminActivities, matchGarminActivities } from "@jim/db";
import { NextResponse } from "next/server";

const PAGE = 300;

/** Garmin activities in Jim, newest first, a page at a time (`?before=` a start time). */
export async function GET(request: Request) {
  try {
    const userId = await requireUserId();
    const db = serviceDb();
    const before = new URL(request.url).searchParams.get("before");
    const beforeDate = before ? new Date(before) : undefined;
    if (beforeDate && Number.isNaN(beforeDate.getTime())) {
      return NextResponse.json({ error: "before must be a date" }, { status: 400 });
    }
    // A workout may have synced since its activity arrived.
    if (!beforeDate) await matchGarminActivities(db, userId);
    const rows = await listGarminActivities(db, userId, { before: beforeDate, limit: PAGE + 1 });
    return NextResponse.json({ activities: rows.slice(0, PAGE), hasMore: rows.length > PAGE });
  } catch (error) {
    return unauthenticatedOrThrow(error);
  }
}
