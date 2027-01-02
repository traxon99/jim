import { setLiveCardio } from "@/lib/cardio/live-store";
import { mutate } from "@/lib/db/mutate";
import { type ExerciseRow, type JimDatabase, db } from "@/lib/db/schema";
import { startEmptySession } from "@/lib/sessions/start-session";
import { getDeviceId } from "@/lib/sync/engine";
import {
  type CardioStart,
  type DistanceUnit,
  type RoundPlan,
  cardioKindOf,
  cardioUsesGps,
  startLiveCardio,
  uuidv7,
} from "@jim/core";

/** The catalog exercise for a slug: the user's own copy when they edited it. */
async function exerciseBySlug(
  slug: string,
  userId: string,
  database: JimDatabase,
): Promise<ExerciseRow | null> {
  const rows = (await database.exercises.where("slug").equals(slug).toArray()).filter(
    (exercise) => !exercise.isArchived,
  );
  return rows.find((exercise) => exercise.ownerId === userId) ?? rows[0] ?? null;
}

/**
 * Starts a workout that is one piece of cardio, already running (issue
 * #1040): the session, its exercise, and the live clock the workout screen
 * opens on.
 */
export async function startCardioSession(
  input: {
    userId: string;
    sport: CardioStart;
    indoors: boolean;
    unit: DistanceUnit;
    rounds: RoundPlan | null;
  },
  database: JimDatabase = db,
): Promise<string> {
  const { userId, sport, indoors, unit, rounds } = input;
  const slug = indoors && sport.indoor ? sport.indoor.slug : sport.slug;
  const exercise = await exerciseBySlug(slug, userId, database);
  if (!exercise) throw new Error(`No exercise for ${slug}`);
  const sessionId = await startEmptySession(userId, database, sport.name);
  const now = new Date();
  const sessionExerciseId = uuidv7();
  await mutate(
    "sessionExercises",
    {
      id: sessionExerciseId,
      userId,
      sessionId,
      exerciseId: exercise.id,
      position: 0,
      supersetGroup: null,
      notes: null,
      stickyNote: null,
      restSeconds: null,
      warmupSets: null,
      updatedAt: now,
      deviceId: await getDeviceId(database),
      deletedAt: null,
      serverSeq: 0,
    },
    database,
  );
  setLiveCardio(
    startLiveCardio(
      {
        sessionId,
        sessionExerciseId,
        exerciseId: exercise.id,
        kind: cardioKindOf(exercise),
        full: true,
        unit,
        gps: !indoors && cardioUsesGps(exercise) ? "on" : "off",
        rounds,
      },
      now.getTime(),
    ),
  );
  return sessionId;
}
