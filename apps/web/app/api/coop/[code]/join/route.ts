import { unauthenticatedOrThrow } from "@/lib/api/route-helpers";
import { loadCoop } from "@/lib/coop/server";
import { ensureUserRow } from "@/lib/db/ensure-user-row";
import { withUserDb } from "@/lib/db/user-scoped";
import { normalizeCoopCode } from "@jim/core";
import { sql } from "drizzle-orm";
import { NextResponse } from "next/server";

const GONE = "This workout has ended or the link is wrong.";

/** Joins (or rejoins) a group; returns it as a member sees it. */
export async function POST(_request: Request, context: RouteContext<"/api/coop/[code]/join">) {
  const code = normalizeCoopCode((await context.params).code);
  if (!code) return NextResponse.json({ error: GONE }, { status: 404 });
  try {
    const coop = await withUserDb(async (tx, userId, email) => {
      await ensureUserRow(tx, userId, email);
      const [row] = await tx.execute<{ id: string | null }>(sql`SELECT join_coop(${code}) AS id`);
      return row?.id ? loadCoop(tx, code) : null;
    });
    if (!coop) return NextResponse.json({ error: GONE }, { status: 404 });
    return NextResponse.json(coop);
  } catch (error) {
    return unauthenticatedOrThrow(error);
  }
}
