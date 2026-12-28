import { unauthenticatedOrThrow } from "@/lib/api/route-helpers";
import { withUserDb } from "@/lib/db/user-scoped";
import { normalizeCoopCode } from "@jim/core";
import { coopMembers } from "@jim/db";
import { and, eq, isNull, sql } from "drizzle-orm";
import { NextResponse } from "next/server";

/** Leaves a group: the others stop seeing your workout. Rejoining with the link undoes it. */
export async function POST(_request: Request, context: RouteContext<"/api/coop/[code]/leave">) {
  const code = normalizeCoopCode((await context.params).code);
  if (!code) return NextResponse.json({ ok: true });
  try {
    await withUserDb((tx, userId) =>
      tx
        .update(coopMembers)
        .set({ leftAt: sql`now()` })
        .where(
          and(
            eq(coopMembers.userId, userId),
            isNull(coopMembers.leftAt),
            sql`${coopMembers.coopId} = (SELECT (get_coop(${code})->>'id')::uuid)`,
          ),
        ),
    );
    return NextResponse.json({ ok: true });
  } catch (error) {
    return unauthenticatedOrThrow(error);
  }
}
