import { z } from "zod";
import { logMeasurement } from "../body/log";
import { dayKey, isDayKey } from "../injuries/days";
import { markSickDay } from "../sick-days";
import { isCardioExercise, isWarmupExercise } from "../warmups/category";
import type { ActiveWorkout } from "../workouts/active-workout";
import { planStrengthExercise } from "../workouts/exercise-plan";
import { afterSetLogged, restSecondsFor } from "../workouts/outline";
import { NO_PREVIOUS_SETS } from "../workouts/previous-sets";
import type { SessionExerciseRow, SessionRow } from "../workouts/rows";
import { completeSet } from "../workouts/sets";
import type { WorkoutStore } from "../workouts/store";
import { prefilledSetSchema } from "./snapshot";

/**
 * The intent inbox (issue #827): what the iOS extensions write. They can't
 * reach the app's database, so each appends one JSON line per action to a
 * file in the App Group, and the app applies them with the functions its own
 * buttons use. A new kind is one more member here and one more case below.
 */
const base = {
  /** A UUIDv7. An entry is applied once per id, however often it's read. */
  id: z.uuid(),
  /** When it was done, which is what the app records. */
  createdAt: z.iso.datetime({ offset: true }).transform((value) => new Date(value)),
  /** What wrote it, e.g. "live-activity", "widget" or "siri". */
  source: z.string().min(1).max(40),
};

export const inboxEntrySchema = z.discriminatedUnion("kind", [
  z.object({ ...base, kind: z.literal("log_prefilled_set"), payload: prefilledSetSchema }),
  z.object({
    ...base,
    kind: z.literal("log_body_measurement"),
    payload: z.object({
      kind: z.literal("bodyweight"),
      value: z.number().positive().max(9999),
      unit: z.enum(["lb", "kg"]),
      measuredAt: z.iso.datetime({ offset: true }).transform((value) => new Date(value)),
    }),
  }),
  z.object({
    ...base,
    kind: z.literal("mark_sick_day"),
    payload: z.object({ day: z.string().refine(isDayKey, "Not a day") }),
  }),
]);
export type InboxEntry = z.infer<typeof inboxEntrySchema>;
export type InboxKind = InboxEntry["kind"];

/** What the app does after an entry, as its own button would: start or stop the rest. */
export interface InboxEffect {
  rest: { sessionId: string; startedAt: Date; seconds: number } | "stop" | null;
}

const NO_EFFECT: InboxEffect = { rest: null };

export interface InboxContext {
  userId: string;
  now: Date;
  loadWorkout(session: SessionRow): Promise<ActiveWorkout>;
}

/** The rest that follows a set, as the exercise's own card works it out. */
function restAfter(
  workout: ActiveWorkout,
  item: SessionExerciseRow,
  setIndex: number,
  startedAt: Date,
): InboxEffect {
  const { session, settings, progression, main, progress } = workout;
  if (session.endedAt) return NO_EFFECT;
  const exercise = workout.exercises.get(item.exerciseId);
  if (exercise && isWarmupExercise(exercise)) return NO_EFFECT;
  const target = workout.targets.get(item.exerciseId);
  const sets = workout.sets.get(item.id) ?? [];
  const remaining =
    exercise && isCardioExercise(exercise)
      ? Math.max(0, (target?.targetSets ?? 0) - sets.length - 1)
      : planStrengthExercise({
          session,
          item,
          exercise,
          target,
          starter: workout.starters.get(item.exerciseId),
          sets,
          previousSets: workout.previous.get(item.exerciseId) ?? NO_PREVIOUS_SETS,
          settings,
          progression,
        }).plan.remainingAfterLogging(setIndex);
  const seconds = restSecondsFor(item, target, settings);
  const { rest } = afterSetLogged({
    items: main,
    progress,
    loggedId: item.id,
    restSeconds: seconds,
    remaining,
  });
  return { rest: rest ? { sessionId: session.id, startedAt, seconds } : "stop" };
}

async function logPrefilledSet(
  store: WorkoutStore,
  entry: Extract<InboxEntry, { kind: "log_prefilled_set" }>,
  context: InboxContext,
): Promise<InboxEffect> {
  const { payload } = entry;
  // The set takes the entry's id, so one saved just before the app was killed
  // isn't logged again.
  if (await store.get("sets", entry.id)) return NO_EFFECT;
  const item = await store.get("sessionExercises", payload.sessionExerciseId);
  if (!item || item.deletedAt) return NO_EFFECT;
  const session = await store.get("sessions", item.sessionId);
  if (!session || session.deletedAt) return NO_EFFECT;
  const workout = await context.loadWorkout(session);
  // Logged in the app or on the Watch in the meantime.
  if (workout.sets.get(item.id)?.some((set) => set.setIndex === payload.setIndex)) return NO_EFFECT;

  const completedAt = entry.createdAt < context.now ? entry.createdAt : context.now;
  await completeSet(store, {
    ...payload,
    id: entry.id,
    completedAt,
    userId: context.userId,
    exerciseId: item.exerciseId,
  });
  return restAfter(workout, item, payload.setIndex, completedAt);
}

/** Applies one entry with the same functions as the app's own buttons. */
export async function applyInboxEntry(
  store: WorkoutStore,
  entry: InboxEntry,
  context: InboxContext,
): Promise<InboxEffect> {
  switch (entry.kind) {
    case "log_prefilled_set":
      return logPrefilledSet(store, entry, context);
    case "log_body_measurement":
      await logMeasurement(store, { ...entry.payload, userId: context.userId });
      return NO_EFFECT;
    case "mark_sick_day": {
      const { day } = entry.payload;
      const today = dayKey(context.now);
      // A day still to come can't be marked; failing would only try it again.
      if (day <= today) await markSickDay(store, { userId: context.userId, day, today });
      return NO_EFFECT;
    }
  }
}

export interface DrainPorts {
  wasApplied(id: string): boolean;
  /** Remembers an id. Called once its entry's changes are saved. */
  recordApplied(id: string): Promise<void>;
  apply(entry: InboxEntry): Promise<void>;
  /** A line that can never be applied, or one that failed this time. */
  onError(error: unknown, line: string): void;
}

/**
 * Applies every entry of an inbox file, in order, each once by id. Resolves
 * true when the file can be emptied: a line that makes no sense is dropped,
 * but one that failed stays to be tried again.
 */
export async function drainInbox(text: string, ports: DrainPorts): Promise<boolean> {
  let clear = true;
  for (const line of text.split("\n")) {
    if (line.trim() === "") continue;
    let entry: InboxEntry;
    try {
      entry = inboxEntrySchema.parse(JSON.parse(line));
    } catch (error) {
      ports.onError(error, line);
      continue;
    }
    if (ports.wasApplied(entry.id)) continue;
    try {
      await ports.apply(entry);
      await ports.recordApplied(entry.id);
    } catch (error) {
      ports.onError(error, line);
      clear = false;
    }
  }
  return clear;
}
