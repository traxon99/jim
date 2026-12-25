import { isUuid, unauthenticatedOrThrow } from "@/lib/api/route-helpers";
import { serviceDb } from "@/lib/db/user-scoped";
import { requireUserId } from "@/lib/strava/auth";
import {
  getGarminActivity,
  getGarminConnection,
  listGarminActivities,
  matchGarminActivities,
  sessions,
} from "@jim/db";
import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";

const REACH_MS = 14 * 60 * 60_000;

/**
 * A workout's heart rate (issue #966): the activity it was recorded in, or
 * the unused ones from around that time to pick from. The phone narrows them
 * to the workout's own calendar day.
 */
export async function GET(_request: Request, context: { params: Promise<{ sessionId: string }> }) {
  const { sessionId } = await context.params;
  if (!isUuid(sessionId)) {
    return NextResponse.json({ error: "Workout not found" }, { status: 404 });
  }
  try {
    const userId = await requireUserId();
    const db = serviceDb();
    const connection = await getGarminConnection(db, userId);
    // Switched off hides it; disconnecting with "keep data" doesn't.
    if (connection && !connection.workoutHeartRate) {
      return NextResponse.json({ activity: null, candidates: [] });
    }
    await matchGarminActivities(db, userId);
    const activity = await getGarminActivity(db, userId, { sessionId });
    if (activity) return NextResponse.json({ activity, candidates: [] });
    const [session] = await db
      .select({ startedAt: sessions.startedAt })
      .from(sessions)
      .where(and(eq(sessions.id, sessionId), eq(sessions.userId, userId)));
    // Not synced yet: nothing to match until it is.
    if (!session) return NextResponse.json({ activity: null, candidates: [] });
    const near = await listGarminActivities(db, userId, {
      from: new Date(session.startedAt.getTime() - 2 * REACH_MS),
      before: new Date(session.startedAt.getTime() + 2 * REACH_MS),
      limit: 50,
    });
    return NextResponse.json({
      activity: null,
      candidates: near.filter((item) => item.sessionId === null),
    });
  } catch (error) {
    return unauthenticatedOrThrow(error);
  }
}
