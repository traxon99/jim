import { readJsonObject, unauthenticatedOrThrow } from "@/lib/api/route-helpers";
import { ensureUserRow } from "@/lib/db/ensure-user-row";
import { withUserDb } from "@/lib/db/user-scoped";
import { generateCoopCode, parseShareSnapshot, shareSnapshotName } from "@jim/core";
import { coopGroups, coopMembers } from "@jim/db";
import { NextResponse } from "next/server";

// Co-op live workouts (issue #976): the host opens a group from the start
// sheet with their routine frozen as a share snapshot; the code is the link.

/** Well past any real routine, but keeps a bad client from storing megabytes. */
const MAX_BODY_BYTES = 256 * 1024;

/** Opens a group: `{ snapshot }` → `{ code }`. The host is its first member. */
export async function POST(request: Request) {
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) {
    return NextResponse.json({ error: "That's too big" }, { status: 413 });
  }
  const body = await readJsonObject(request);
  const snapshot = parseShareSnapshot(body?.snapshot);
  if (!snapshot || snapshot.kind !== "routine") {
    return NextResponse.json({ error: "Invalid routine" }, { status: 400 });
  }
  try {
    const code = await withUserDb(async (tx, userId, email) => {
      await ensureUserRow(tx, userId, email);
      // A clash on 31^8 codes is all but impossible; try a few anyway.
      for (let attempt = 0; attempt < 5; attempt++) {
        const candidate = generateCoopCode();
        const [row] = await tx
          .insert(coopGroups)
          .values({ code: candidate, hostId: userId, name: shareSnapshotName(snapshot), snapshot })
          .onConflictDoNothing({ target: coopGroups.code })
          .returning({ id: coopGroups.id });
        if (row) {
          await tx.insert(coopMembers).values({ coopId: row.id, userId });
          return candidate;
        }
      }
      return null;
    });
    if (!code) return NextResponse.json({ error: "Couldn't open it" }, { status: 500 });
    return NextResponse.json({ code });
  } catch (error) {
    return unauthenticatedOrThrow(error);
  }
}
