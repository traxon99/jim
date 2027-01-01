import { z } from "zod";
import { bodyweightSeries } from "../body/series";
import { exerciseDisplayName } from "../exercises/machine";
import { accountStreak } from "../history/account-streak";
import { predictedOneRepMaxByExercise } from "../history/predicted-by-exercise";
import { addWeeks, startOfWeek } from "../history/week-grouping";
import { dayKey } from "../injuries/days";
import type { ProgramItemLike } from "../programs/next-workout";
import { isRestDay, programSuggestion } from "../programs/program-suggestion";
import { ROUTINE_ICON_COLORS } from "../routines/icon";
import { isFocusExerciseComplete, resolveNextSetExerciseIndex } from "../sessions/focus-exercise";
import { SET_LIMITS } from "../sessions/set-limits";
import { clampWeeklyWorkoutGoal } from "../social/week-rings";
import { supersetFollowUp, supersetLabels } from "../supersets/supersets";
import { isCardioExercise, isWarmupExercise, isWarmupRoutine } from "../warmups/category";
import type { ActiveWorkout } from "../workouts/active-workout";
import {
  nextSetIndex,
  planStrengthExercise,
  planWarmupExercise,
  suggestedCardioSet,
} from "../workouts/exercise-plan";
import { restSecondsFor } from "../workouts/outline";
import { NO_PREVIOUS_SETS } from "../workouts/previous-sets";
import type {
  AccountSettings,
  BodyMeasurementRow,
  ExerciseRow,
  ProgramRow,
  RoutineRow,
  SessionExerciseRow,
  SessionRow,
  SetRow,
  SickDayRow,
} from "../workouts/rows";

/**
 * The widget snapshot (issue #827): everything the iOS extensions show, as
 * one JSON file in the App Group. The app computes it here and the Swift
 * side only displays it, so a widget can't disagree with the app. Swift
 * decodes this shape by hand: a change to it bumps `SNAPSHOT_VERSION`.
 */
export const SNAPSHOT_VERSION = 1;

const instant = z.iso.datetime();
const day = z.iso.date();
const unit = z.enum(["lb", "kg"]);
const setKind = z.enum(["warmup", "working", "drop", "failure"]);

/** The set an extension may log as it stands, sent back whole in `log_prefilled_set`. */
export const prefilledSetSchema = z.object({
  sessionExerciseId: z.uuid(),
  setIndex: z.number().int().nonnegative(),
  kind: setKind,
  /** In the snapshot's `units`. */
  weight: z.number().nonnegative().max(SET_LIMITS.weight).nullable(),
  reps: z.number().int().nonnegative().max(SET_LIMITS.reps).nullable(),
  durationSeconds: z.number().nonnegative().max(SET_LIMITS.durationSeconds).nullable(),
  /** Miles with lb, kilometres with kg. */
  distance: z.number().nonnegative().max(SET_LIMITS.distance).nullable(),
  calibration: z.boolean(),
});
export type PrefilledSet = z.infer<typeof prefilledSetSchema>;

const activeSchema = z.object({
  sessionId: z.uuid(),
  name: z.string().nullable(),
  startedAt: instant,
  /** The exercise to do now; null in a workout with none added yet. */
  exercise: z
    .object({
      sessionExerciseId: z.uuid(),
      name: z.string(),
      /** Its place in the workout, from 1. */
      position: z.number().int().positive(),
      count: z.number().int().positive(),
      /** "A1" in a superset. */
      supersetLabel: z.string().nullable(),
      isWarmup: z.boolean(),
      loggedSets: z.number().int().nonnegative(),
      /** Null with no planned number of sets. */
      targetSets: z.number().int().nullable(),
      /** The rest its sets are followed by; 0 for none. */
      restSeconds: z.number().int().nonnegative(),
    })
    .nullable(),
  /** The next set as the app prefills it; null when there's nothing it could log as is. */
  next: prefilledSetSchema.extend({ label: z.string() }).nullable(),
  /** When the rest under way ends. */
  restEndsAt: instant.nullable(),
});

const measurement = z.object({
  value: z.number(),
  /** "Garmin" for a Garmin scale's weigh-in, which has to say so (ADR-030). */
  source: z.string().nullable(),
});

export const widgetSnapshotSchema = z.object({
  version: z.literal(SNAPSHOT_VERSION),
  generatedAt: instant,
  signedIn: z.boolean(),
  units: unit,
  active: activeSchema.nullable(),
  /** What the program suggests today and the six days after; empty with no program. */
  upNextByDay: z.array(
    z.object({
      day,
      /** On a rest day, the workout that follows it. */
      routineId: z.uuid(),
      routineName: z.string(),
      color: z.enum(ROUTINE_ICON_COLORS),
      isRestDay: z.boolean(),
      /** That day's workouts are done, so this one is for `scheduledFor`. */
      doneToday: z.boolean(),
      scheduledFor: day.nullable(),
    }),
  ),
  /** The routines to start by name: no warm-ups, one-offs or deleted ones. */
  routines: z.array(z.object({ id: z.uuid(), name: z.string() })),
  streak: z.object({
    weeks: z.number().int().nonnegative(),
    weeklyTarget: z.number().int().positive(),
  }),
  weekRing: z.object({
    done: z.number().int().nonnegative(),
    goal: z.number().int().positive(),
    /** From this moment `done` is 0. */
    weekEndsAt: instant,
  }),
  /** Every lift with weighted sets, at its exercise page's predicted 1RM. */
  e1rmByLift: z.array(
    z.object({
      slug: z.string(),
      name: z.string(),
      aliases: z.array(z.string()),
      e1rm: z.number(),
    }),
  ),
  bodyweight: z
    .object({
      unit,
      latest: measurement.extend({ measuredAt: instant }),
      /** The last 30 days' weigh-ins, oldest first, one a day. */
      points: z.array(measurement.extend({ day })),
    })
    .nullable(),
});
export type WidgetSnapshot = z.infer<typeof widgetSnapshotSchema>;
export type SnapshotActive = z.infer<typeof activeSchema>;
/** Everything but the workout in progress: the part that takes years of history to compute. */
export type SnapshotOverview = Omit<
  WidgetSnapshot,
  "version" | "generatedAt" | "signedIn" | "active"
>;

/** The exercise to do now: on through a superset, else on from the one last logged to. */
function currentIndex({ main, progress, lastLoggedId }: ActiveWorkout): number {
  const byId = new Map(progress.map((entry) => [entry.id, entry]));
  const complete = (id: string) => {
    const entry = byId.get(id);
    return entry !== undefined && isFocusExerciseComplete(entry);
  };
  const hintId = lastLoggedId && supersetFollowUp(main, lastLoggedId, complete).nextId;
  return resolveNextSetExerciseIndex(progress, { hintId: hintId || null, lastLoggedId });
}

function nextSet(workout: ActiveWorkout, item: SessionExerciseRow): SnapshotActive["next"] {
  const { settings, progression, session } = workout;
  const exercise = workout.exercises.get(item.exerciseId);
  const target = workout.targets.get(item.exerciseId);
  const sets = workout.sets.get(item.id) ?? [];
  const blank = {
    sessionExerciseId: item.id,
    setIndex: nextSetIndex(sets),
    kind: "working" as const,
    label: String(sets.length + 1),
    weight: null,
    reps: null,
    durationSeconds: null,
    distance: null,
    calibration: false,
  };

  if (exercise && isWarmupExercise(exercise)) {
    const { timed, planned, targetSets } = planWarmupExercise(exercise, target);
    if (planned === null || sets.length >= targetSets) return null;
    return { ...blank, kind: "warmup", [timed ? "durationSeconds" : "reps"]: planned };
  }
  if (exercise && isCardioExercise(exercise)) {
    const { distance, seconds } = suggestedCardioSet(exercise, target, sets);
    if (distance === null && seconds === null) return null;
    if (sets.length >= (target?.targetSets ?? 1)) return null;
    return { ...blank, distance, durationSeconds: seconds };
  }

  const previousSets = workout.previous.get(item.exerciseId) ?? NO_PREVIOUS_SETS;
  const { plan } = planStrengthExercise({
    session,
    item,
    exercise,
    target,
    starter: workout.starters.get(item.exerciseId),
    sets,
    previousSets,
    settings,
    progression,
  });
  const [setIndex] = plan.toLog;
  if (setIndex === undefined) return null;
  const values = plan.valuesFor(setIndex);
  // Nothing to go on: the app's boxes are blank, so there's nothing to log.
  if (values.weight === null && values.reps === null) return null;
  // Nor can a lift that needs a weight be logged without one (issue #985).
  if (plan.problemWith(setIndex, exercise)) return null;
  return {
    ...blank,
    setIndex,
    label: plan.nextLabel,
    kind: values.kind,
    weight: values.weight,
    reps: values.reps,
    calibration: values.calibration,
  };
}

/** The workout in progress, as the Lock Screen and the Watch show it. */
export function snapshotActive(workout: ActiveWorkout, restEndsAt: Date | null): SnapshotActive {
  const { session, settings, warmups, main, progress } = workout;
  const items = [...warmups, ...main];
  const index = currentIndex(workout);
  const item = items[index];
  const entry = progress[index];
  const exercise = item && workout.exercises.get(item.exerciseId);
  const isWarmup = index < warmups.length;
  return {
    sessionId: session.id,
    name: session.name,
    startedAt: session.startedAt.toISOString(),
    exercise:
      item && entry
        ? {
            sessionExerciseId: item.id,
            name: exercise ? exerciseDisplayName(exercise) : "Exercise",
            position: index + 1,
            count: items.length,
            supersetLabel: supersetLabels(main).get(item.id) ?? null,
            isWarmup,
            loggedSets: entry.loggedSetCount,
            targetSets: entry.targetSetCount,
            // Warm-ups have a timer of their own, not a rest (issue #59).
            restSeconds: isWarmup
              ? 0
              : restSecondsFor(item, workout.targets.get(item.exerciseId), settings),
          }
        : null,
    next: item ? nextSet(workout, item) : null,
    restEndsAt: restEndsAt?.toISOString() ?? null,
  };
}

const UP_NEXT_DAYS = 7;
const BODYWEIGHT_DAYS = 30;

const addDays = (date: Date, days: number, hour = 0) =>
  // By calendar date rather than 24h steps, so a DST change can't drift it.
  new Date(date.getFullYear(), date.getMonth(), date.getDate() + days, hour);

export interface SnapshotTables {
  settings: Pick<AccountSettings, "units" | "weekStart" | "weeklyWorkoutGoal">;
  sessions: readonly SessionRow[];
  sessionExercises: readonly SessionExerciseRow[];
  sets: readonly SetRow[];
  exercises: readonly ExerciseRow[];
  programs: readonly ProgramRow[];
  programRoutines: readonly (ProgramItemLike & { programId: string })[];
  routines: readonly RoutineRow[];
  bodyMeasurements: readonly BodyMeasurementRow[];
  sickDays: readonly SickDayRow[];
}

function upNextByDay(tables: SnapshotTables, now: Date): SnapshotOverview["upNextByDay"] {
  const program = tables.programs.find((row) => row.isActive && !row.deletedAt);
  if (!program) return [];
  const items = tables.programRoutines.filter((item) => item.programId === program.id);
  return Array.from({ length: UP_NEXT_DAYS }, (_, offset) =>
    offset === 0 ? now : addDays(now, offset, 12),
  ).flatMap((date) => {
    const { next, routine } = programSuggestion({
      mode: program.mode,
      items,
      sessions: tables.sessions,
      routines: tables.routines,
      now: date,
    });
    if (!next || !routine) return [];
    return [
      {
        day: dayKey(date),
        routineId: routine.id,
        routineName: routine.name,
        color: routine.iconColor,
        isRestDay: isRestDay(next),
        doneToday: next.doneToday,
        scheduledFor: next.date && dayKey(next.date),
      },
    ];
  });
}

function bodyweight(tables: SnapshotTables, now: Date): SnapshotOverview["bodyweight"] {
  const unit = tables.settings.units;
  const series = bodyweightSeries(tables.bodyMeasurements, unit);
  const latest = series.at(-1);
  if (!latest) return null;
  const since = addDays(now, 1 - BODYWEIGHT_DAYS);
  const byDay = new Map(
    series
      .filter((point) => point.measuredAt >= since)
      .map((point) => {
        const day = dayKey(point.measuredAt);
        return [day, { day, value: point.value, source: point.source ?? null }] as const;
      }),
  );
  return {
    unit,
    latest: {
      value: latest.value,
      source: latest.source ?? null,
      measuredAt: latest.measuredAt.toISOString(),
    },
    points: [...byDay.values()],
  };
}

/** Everything but the workout in progress. */
export function snapshotOverview(tables: SnapshotTables, now: Date): SnapshotOverview {
  const { settings, sessions, sessionExercises, sets } = tables;
  const { weekStart } = settings;
  const streak = accountStreak({ ...tables, weekStart, now });
  const predictions = predictedOneRepMaxByExercise(sessions, sessionExercises, sets, now);
  return {
    units: settings.units,
    upNextByDay: upNextByDay(tables, now),
    routines: tables.routines
      .filter((routine) => !routine.deletedAt && !routine.oneOff && !isWarmupRoutine(routine))
      .sort((a, b) => a.position - b.position)
      .map(({ id, name }) => ({ id, name })),
    streak: { weeks: streak.current, weeklyTarget: streak.weeklyTarget },
    weekRing: {
      done: streak.thisWeek,
      goal: clampWeeklyWorkoutGoal(settings.weeklyWorkoutGoal),
      weekEndsAt: addWeeks(startOfWeek(now, weekStart), 1, weekStart).toISOString(),
    },
    e1rmByLift: tables.exercises.flatMap((exercise) => {
      const prediction = predictions.get(exercise.id);
      if (!prediction || isWarmupExercise(exercise)) return [];
      const { slug, aliases } = exercise;
      return [{ slug, name: exerciseDisplayName(exercise), aliases, e1rm: prediction.value }];
    }),
    bodyweight: bodyweight(tables, now),
  };
}

export function buildWidgetSnapshot(input: {
  /** Null when signed out: extensions say to open Jim, and hold nobody's data. */
  account: { overview: SnapshotOverview; active: SnapshotActive | null } | null;
  now: Date;
}): WidgetSnapshot {
  const { account, now } = input;
  return {
    version: SNAPSHOT_VERSION,
    generatedAt: now.toISOString(),
    signedIn: account !== null,
    active: account?.active ?? null,
    ...(account?.overview ?? {
      units: "lb",
      upNextByDay: [],
      routines: [],
      streak: { weeks: 0, weeklyTarget: 1 },
      weekRing: { done: 0, goal: 1, weekEndsAt: now.toISOString() },
      e1rmByLift: [],
      bodyweight: null,
    }),
  };
}
