import { isUuid, readJsonObject, unauthenticatedOrThrow } from "@/lib/api/route-helpers";
import { loadCoop } from "@/lib/coop/server";
import { withUserDb } from "@/lib/db/user-scoped";
import { normalizeCoopCode, parseCoopState } from "@jim/core";
import { coopMembers } from "@jim/db";
import { and, eq, isNull, sql } from "drizzle-orm";
import { NextResponse } from "next/server";

const GONE = "This workout has ended or the link is wrong.";
const MAX_BODY_BYTES = 64 * 1024;

/**
 * The live tick (issue #976): `{ sessionId?, state? }` saves the caller's own
 * workout summary on their member row, then returns the group with everyone's.
 * The phone calls it every few seconds while the workout is on screen.
 */
export async function POST(request: Request, context: RouteContext<"/api/coop/[code]/state">) {
  const code = normalizeCoopCode((await context.params).code);
  if (!code) return NextResponse.json({ error: GONE }, { status: 404 });
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) {
    return NextResponse.json({ error: "That's too big" }, { status: 413 });
  }
  const body = await readJsonObject(request);
  if (!body) return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  const state = body.state === undefined ? undefined : parseCoopState(body.state);
  if (state === null) return NextResponse.json({ error: "Invalid state" }, { status: 400 });
  const sessionId = body.sessionId === undefined ? undefined : body.sessionId;
  if (sessionId !== undefined && !isUuid(sessionId)) {
    return NextResponse.json({ error: "Invalid session" }, { status: 400 });
  }

  try {
    const coop = await withUserDb(async (tx, userId) => {
      if (state !== undefined || sessionId !== undefined) {
        // Your own row, under RLS; a group you left or never joined has none to update.
        await tx
          .update(coopMembers)
          .set({
            ...(sessionId !== undefined ? { sessionId } : {}),
            ...(state !== undefined ? { state, stateAt: sql`now()` } : {}),
          })
          .where(
            and(
              eq(coopMembers.userId, userId),
              isNull(coopMembers.leftAt),
              sql`${coopMembers.coopId} = (SELECT (get_coop(${code})->>'id')::uuid)`,
            ),
          );
      }
      return loadCoop(tx, code);
    });
    if (!coop?.isMember) return NextResponse.json({ error: GONE }, { status: 404 });
    return NextResponse.json(coop);
  } catch (error) {
    return unauthenticatedOrThrow(error);
  }
}
