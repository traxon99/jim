import { mutate } from "@/lib/db/mutate";
import { type JimDatabase, db } from "@/lib/db/schema";
import { getDeviceId } from "@/lib/sync/engine";
import { pickDefaultRoutineIcon, uuidv7 } from "@jim/core";

/** Adds an empty workout routine by name, with the icon the New routine form would pick. */
export async function createRoutine(
  userId: string,
  name: string,
  database: JimDatabase = db,
): Promise<string> {
  const deviceId = await getDeviceId(database);
  const now = new Date();
  const existing = await database.routines.toArray();
  const icon = pickDefaultRoutineIcon(
    existing
      .filter((routine) => !routine.deletedAt)
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
      .map(({ iconShape, iconColor }) => ({ iconShape, iconColor })),
  );
  const id = uuidv7();
  await mutate(
    "routines",
    {
      id,
      userId,
      name: name.trim(),
      notes: null,
      position: existing.length,
      folder: null,
      kind: "strength",
      warmupRoutineId: null,
      warmupMinutes: null,
      oneOff: false,
      oneOffExpiresAt: null,
      oneOffDay: null,
      iconShape: icon.iconShape,
      iconColor: icon.iconColor,
      createdAt: now,
      updatedAt: now,
      deviceId,
      deletedAt: null,
      serverSeq: 0,
    },
    database,
  );
  return id;
}
