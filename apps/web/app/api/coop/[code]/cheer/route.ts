import { isUuid, readJsonObject, unauthenticatedOrThrow } from "@/lib/api/route-helpers";
import { withUserDb } from "@/lib/db/user-scoped";
import { isCoopCheer, normalizeCoopCode } from "@jim/core";
import { sql } from "drizzle-orm";
import { NextResponse } from "next/server";

/** Sends a member of the same group a cheer: `{ to, emoji }`. */
export async function POST(request: Request, context: RouteContext<"/api/coop/[code]/cheer">) {
  const code = normalizeCoopCode((await context.params).code);
  const body = await readJsonObject(request);
  if (!code || !body || !isUuid(body.to) || !isCoopCheer(body.emoji)) {
    return NextResponse.json({ error: "Invalid cheer" }, { status: 400 });
  }
  const { to, emoji } = body;
  try {
    const sent = await withUserDb(async (tx) => {
      const [row] = await tx.execute<{ ok: boolean }>(
        sql`SELECT send_coop_cheer(${code}, ${to}::uuid, ${emoji}) AS ok`,
      );
      return row?.ok === true;
    });
    if (!sent) return NextResponse.json({ error: "They've left" }, { status: 404 });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return unauthenticatedOrThrow(error);
  }
}
