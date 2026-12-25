import { isUuid, readJsonObject, unauthenticatedOrThrow } from "@/lib/api/route-helpers";
import { serviceDb } from "@/lib/db/user-scoped";
import { requireUserId } from "@/lib/strava/auth";
import { getGarminActivity, removeGarminActivity, setGarminActivityWorkout } from "@jim/db";
import { NextResponse } from "next/server";

type Context = { params: Promise<{ id: string }> };
const notFound = () => NextResponse.json({ error: "Activity not found" }, { status: 404 });

/** One activity with its samples. */
export async function GET(_request: Request, context: Context) {
  const { id } = await context.params;
  if (!isUuid(id)) return notFound();
  try {
    const userId = await requireUserId();
    const activity = await getGarminActivity(serviceDb(), userId, { id });
    return activity ? NextResponse.json({ activity }) : notFound();
  } catch (error) {
    return unauthenticatedOrThrow(error);
  }
}

/** Puts the activity on a workout (`sessionId`), or takes it off (`null`). */
export async function PATCH(request: Request, context: Context) {
  const { id } = await context.params;
  const body = await readJsonObject(request);
  if (!isUuid(id)) return notFound();
  if (!body || !(body.sessionId === null || isUuid(body.sessionId))) {
    return NextResponse.json({ error: "Expected { sessionId }" }, { status: 400 });
  }
  try {
    const userId = await requireUserId();
    const done = await setGarminActivityWorkout(serviceDb(), userId, id, body.sessionId);
    return done ? new NextResponse(null, { status: 204 }) : notFound();
  } catch (error) {
    return unauthenticatedOrThrow(error);
  }
}

/** "Remove from Jim". It stays in Garmin Connect. */
export async function DELETE(_request: Request, context: Context) {
  const { id } = await context.params;
  if (!isUuid(id)) return notFound();
  try {
    const userId = await requireUserId();
    const done = await removeGarminActivity(serviceDb(), userId, id);
    return done ? new NextResponse(null, { status: 204 }) : notFound();
  } catch (error) {
    return unauthenticatedOrThrow(error);
  }
}
