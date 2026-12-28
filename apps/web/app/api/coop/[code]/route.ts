import { unauthenticatedOrThrow } from "@/lib/api/route-helpers";
import { loadCoop } from "@/lib/coop/server";
import { withUserDb } from "@/lib/db/user-scoped";
import { normalizeCoopCode } from "@jim/core";
import { NextResponse } from "next/server";

const GONE = "This workout has ended or the link is wrong.";

/** A group by its code: anyone signed in sees who's in it; members see their workouts too. */
export async function GET(_request: Request, context: RouteContext<"/api/coop/[code]">) {
  const code = normalizeCoopCode((await context.params).code);
  if (!code) return NextResponse.json({ error: GONE }, { status: 404 });
  try {
    const coop = await withUserDb((tx) => loadCoop(tx, code), { readOnly: true });
    if (!coop) return NextResponse.json({ error: GONE }, { status: 404 });
    return NextResponse.json(coop);
  } catch (error) {
    return unauthenticatedOrThrow(error);
  }
}
