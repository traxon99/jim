import { isUuid, unauthenticated } from "@/lib/api/route-helpers";
import { UnauthenticatedError, withUserDb } from "@/lib/db/user-scoped";
import { loadFriendSuggestions } from "@/lib/friends/feed-data";
import { sql } from "drizzle-orm";
import { NextResponse } from "next/server";

/** People you may know (#754), ranked by mutual friends. */
export async function GET() {
  try {
    const suggestions = await withUserDb(loadFriendSuggestions, { readOnly: true });
    return NextResponse.json({ suggestions });
  } catch (error) {
    if (error instanceof UnauthenticatedError) return unauthenticated();
    throw error;
  }
}

/** Remembers that the signed-in user dismissed a suggestion card. */
export async function DELETE(request: Request) {
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const userId = body?.userId;
  if (typeof userId !== "string" || !isUuid(userId)) {
    return NextResponse.json({ error: "Invalid user" }, { status: 400 });
  }

  try {
    await withUserDb(async (tx) => {
      await tx.execute(sql`SELECT dismiss_friend_suggestion(${userId}::uuid)`);
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof UnauthenticatedError) return unauthenticated();
    throw error;
  }
}
