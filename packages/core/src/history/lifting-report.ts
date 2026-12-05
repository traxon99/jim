import { type MachineDetails, exerciseDisplayName } from "../exercises/machine";
import { dayKey } from "../injuries/days";
import { estimateOneRepMax } from "../one-rep-max";
import { type PrKind, isVisiblePr, repsAtWeightExerciseIds } from "../sessions/personal-records";
import { deriveUntitledSessionName } from "./session-display-name";
import { PRIMARY_MUSCLE_VOLUME_WEIGHT, SECONDARY_MUSCLE_VOLUME_WEIGHT } from "./volume-by-muscle";

/**
 * The lifting report an admin pulls for a user and sends them as a PDF
 * (issue #934). Pure: the caller loads one user's rows for a range of their
 * local days and this shapes them, so the web PDF and the MCP tool read the
 * same numbers. Days are YYYY-MM-DD in the user's stored zone.
 */

/** Longest range a report covers, matching the MCP insight tools. */
export const LIFTING_REPORT_MAX_DAYS = 366;
/** The range the admin page starts on. */
export const LIFTING_REPORT_DEFAULT_DAYS = 90;
export const LIFTING_REPORT_TOP_LIFTS = 6;
export const LIFTING_REPORT_RECENT_WORKOUTS = 10;
export const LIFTING_REPORT_MAX_PRS = 12;

export interface LiftingReportSet {
  sessionId: string;
  exerciseId: string;
  completedAt: Date;
  /** warmup | working | drop | failure; warm-up sets are left out. */
  kind: string;
  weight: number | null;
  reps: number | null;
  durationSeconds: number | null;
  rpe: number | null;
}

export interface LiftingReportSession {
  id: string;
  name: string | null;
  startedAt: Date;
  endedAt: Date | null;
}

export interface LiftingReportExercise extends MachineDetails {
  id: string;
  name: string;
  category: "strength" | "warmup" | "cardio" | null;
  trackingType?: string | null;
  primaryMuscles: readonly string[];
  secondaryMuscles: readonly string[];
}

export interface LiftingReportPr {
  exerciseId: string;
  kind: PrKind;
  value: number;
  achievedAt: Date;
}

export interface LiftingReportInput {
  from: string;
  to: string;
  timeZone?: string;
  /** 0 = Sunday .. 6 = Saturday. */
  weekStart: number;
  units: "lb" | "kg";
  /** Advanced mode with RPE on; Simple mode leaves RPE out. */
  showRpe: boolean;
  weeklyWorkoutGoal: number;
  sets: readonly LiftingReportSet[];
  sessions: readonly LiftingReportSession[];
  exercises: readonly LiftingReportExercise[];
  prs: readonly LiftingReportPr[];
}

export interface LiftingReportWeek {
  /** The week's first local day. */
  weekStart: string;
  workouts: number;
  sets: number;
  volume: number;
}

export interface LiftingReportMuscle {
  muscle: string;
  sets: number;
  setsPerWeek: number;
}

export interface LiftingReportLift {
  exerciseId: string;
  name: string;
  sets: number;
  workouts: number;
  /** Best e1RM of the first and last workout in range, and the best of all. */
  firstE1rm: number;
  lastE1rm: number;
  bestE1rm: number;
  /** lastE1rm − firstE1rm. */
  change: number;
  best: { weight: number; reps: number; date: string };
  /** Average logged RPE of its working sets; null in Simple mode or none logged. */
  averageRpe: number | null;
  /** One point per workout, oldest first. */
  series: { date: string; e1rm: number }[];
}

export interface LiftingReportPrRow {
  exerciseName: string;
  kind: PrKind;
  value: number;
  date: string;
}

export interface LiftingReportWorkout {
  date: string;
  name: string;
  minutes: number | null;
  sets: number;
  volume: number;
}

export interface LiftingReport {
  from: string;
  to: string;
  days: number;
  weeks: number;
  units: "lb" | "kg";
  showRpe: boolean;
  weeklyWorkoutGoal: number;
  summary: {
    workouts: number;
    workoutsPerWeek: number;
    workingSets: number;
    volume: number;
    trainingMinutes: number;
    prs: number;
    /** Weeks with at least weeklyWorkoutGoal workouts. */
    weeksOnGoal: number;
  };
  byWeek: LiftingReportWeek[];
  muscles: LiftingReportMuscle[];
  topLifts: LiftingReportLift[];
  prs: LiftingReportPrRow[];
  recentWorkouts: LiftingReportWorkout[];
}

const nameOf = (exercise: LiftingReportExercise | undefined) =>
  exercise ? exerciseDisplayName(exercise) : "Unknown exercise";

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 24 * 60 * 60 * 1000;

function dayIndex(day: string): number {
  return Date.parse(`${day}T00:00:00Z`) / DAY_MS;
}

function dayFromIndex(index: number): string {
  return new Date(index * DAY_MS).toISOString().slice(0, 10);
}

/** The first day of the week holding `day`, in the user's week scheme. */
export function reportWeekStart(day: string, weekStart: number): string {
  const index = dayIndex(day);
  const weekday = new Date(index * DAY_MS).getUTCDay();
  return dayFromIndex(index - ((weekday - weekStart + 7) % 7));
}

/**
 * Checks a report range, YYYY-MM-DD both ends inclusive. Returns an error
 * message, or null when it's fine.
 */
export function liftingReportRangeError(from: string, to: string): string | null {
  if (
    !DAY_RE.test(from) ||
    !DAY_RE.test(to) ||
    Number.isNaN(dayIndex(from)) ||
    Number.isNaN(dayIndex(to))
  ) {
    return "Dates must be YYYY-MM-DD.";
  }
  if (dayFromIndex(dayIndex(from)) !== from || dayFromIndex(dayIndex(to)) !== to) {
    return "That date doesn't exist.";
  }
  if (from > to) return "The start date is after the end date.";
  if (dayIndex(to) - dayIndex(from) + 1 > LIFTING_REPORT_MAX_DAYS) {
    return `A report covers at most ${LIFTING_REPORT_MAX_DAYS} days.`;
  }
  return null;
}

/** The default range: the last 90 days up to today, in the user's zone. */
export function defaultLiftingReportRange(
  now: Date,
  timeZone?: string,
): { from: string; to: string } {
  const to = dayKey(now, timeZone);
  return { from: dayFromIndex(dayIndex(to) - (LIFTING_REPORT_DEFAULT_DAYS - 1)), to };
}

const round = (value: number, places = 1) => {
  const factor = 10 ** places;
  return Math.round(value * factor) / factor;
};

export function buildLiftingReport(input: LiftingReportInput): LiftingReport {
  const { from, to, timeZone, weekStart } = input;
  const inRange = (date: Date) => {
    const day = dayKey(date, timeZone);
    return day >= from && day <= to;
  };
  const days = dayIndex(to) - dayIndex(from) + 1;

  const exercises = new Map(input.exercises.map((exercise) => [exercise.id, exercise]));
  const isStrength = (id: string) => {
    const exercise = exercises.get(id);
    return exercise !== undefined && (exercise.category ?? "strength") === "strength";
  };

  // Working sets of strength lifts in range; warm-ups and cardio aren't lifting.
  const sets = input.sets
    .filter(
      (set) => set.kind !== "warmup" && isStrength(set.exerciseId) && inRange(set.completedAt),
    )
    .sort((a, b) => a.completedAt.getTime() - b.completedAt.getTime());
  const volumeOf = (set: LiftingReportSet) =>
    set.weight != null && set.reps != null && set.weight > 0 && set.reps > 0
      ? set.weight * set.reps
      : 0;

  // A workout counts once it's finished and has a working set.
  const setsBySession = new Map<string, LiftingReportSet[]>();
  for (const set of sets) {
    const list = setsBySession.get(set.sessionId);
    if (list) list.push(set);
    else setsBySession.set(set.sessionId, [set]);
  }
  const workouts = input.sessions
    .filter((session) => session.endedAt !== null && setsBySession.has(session.id))
    .sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime());
  const workoutDay = new Map(
    workouts.map((session) => [session.id, dayKey(session.startedAt, timeZone)]),
  );

  // Every week the range touches, even rest weeks, oldest first.
  const weekKeys: string[] = [];
  for (
    let week = reportWeekStart(from, weekStart);
    week <= to;
    week = dayFromIndex(dayIndex(week) + 7)
  ) {
    weekKeys.push(week);
  }
  const weeks = new Map<string, LiftingReportWeek>(
    weekKeys.map((week) => [week, { weekStart: week, workouts: 0, sets: 0, volume: 0 }]),
  );
  for (const session of workouts) {
    const week = weeks.get(reportWeekStart(workoutDay.get(session.id) as string, weekStart));
    if (week) week.workouts += 1;
  }
  for (const set of sets) {
    const week = weeks.get(reportWeekStart(dayKey(set.completedAt, timeZone), weekStart));
    if (!week) continue;
    week.sets += 1;
    week.volume += volumeOf(set);
  }
  const byWeek = [...weeks.values()];
  // Weeks the range only partly covers make per-week rates read low; count days.
  const weekSpan = days / 7;

  // Sets per muscle group, a secondary muscle counting half (like Volume).
  const muscleSets = new Map<string, number>();
  for (const set of sets) {
    const exercise = exercises.get(set.exerciseId) as LiftingReportExercise;
    const counts = (set.reps ?? 0) > 0 || (set.durationSeconds ?? 0) > 0;
    if (!counts) continue;
    for (const muscle of exercise.primaryMuscles) {
      muscleSets.set(muscle, (muscleSets.get(muscle) ?? 0) + PRIMARY_MUSCLE_VOLUME_WEIGHT);
    }
    for (const muscle of exercise.secondaryMuscles) {
      muscleSets.set(muscle, (muscleSets.get(muscle) ?? 0) + SECONDARY_MUSCLE_VOLUME_WEIGHT);
    }
  }
  const muscles = [...muscleSets.entries()]
    .map(([muscle, count]) => ({
      muscle,
      sets: round(count),
      setsPerWeek: round(count / weekSpan),
    }))
    .sort((a, b) => b.sets - a.sets || a.muscle.localeCompare(b.muscle));

  const topLifts = topLiftsOf(sets, exercises, input.showRpe, timeZone);

  const repsExercises = repsAtWeightExerciseIds(input.exercises);
  const prs = input.prs
    .filter((pr) => inRange(pr.achievedAt) && isVisiblePr(pr, repsExercises))
    .sort((a, b) => b.achievedAt.getTime() - a.achievedAt.getTime());
  // A lift that set several PRs in range shows its latest of each kind.
  const seenPr = new Set<string>();
  const prRows: LiftingReportPrRow[] = [];
  for (const pr of prs) {
    const key = `${pr.exerciseId}:${pr.kind}`;
    if (seenPr.has(key)) continue;
    seenPr.add(key);
    prRows.push({
      exerciseName: nameOf(exercises.get(pr.exerciseId)),
      kind: pr.kind,
      value: pr.value,
      date: dayKey(pr.achievedAt, timeZone),
    });
  }

  const minutesOf = (session: LiftingReportSession) =>
    session.endedAt
      ? Math.max(0, Math.round((session.endedAt.getTime() - session.startedAt.getTime()) / 60000))
      : null;
  const recentWorkouts = workouts.slice(0, LIFTING_REPORT_RECENT_WORKOUTS).map((session) => {
    const sessionSets = setsBySession.get(session.id) ?? [];
    return {
      date: workoutDay.get(session.id) as string,
      name:
        session.name?.trim() ||
        deriveUntitledSessionName(
          session.startedAt,
          sessionSets.map((set) => ({
            primaryMuscles: exercises.get(set.exerciseId)?.primaryMuscles ?? [],
          })),
          timeZone,
        ),
      minutes: minutesOf(session),
      sets: sessionSets.length,
      volume: round(
        sessionSets.reduce((sum, set) => sum + volumeOf(set), 0),
        0,
      ),
    };
  });

  const goal = Math.max(1, input.weeklyWorkoutGoal);
  return {
    from,
    to,
    days,
    weeks: byWeek.length,
    units: input.units,
    showRpe: input.showRpe,
    weeklyWorkoutGoal: goal,
    summary: {
      workouts: workouts.length,
      workoutsPerWeek: round(workouts.length / weekSpan),
      workingSets: sets.length,
      volume: round(
        sets.reduce((sum, set) => sum + volumeOf(set), 0),
        0,
      ),
      trainingMinutes: workouts.reduce((sum, session) => sum + (minutesOf(session) ?? 0), 0),
      prs: prRows.length,
      weeksOnGoal: byWeek.filter((week) => week.workouts >= goal).length,
    },
    byWeek,
    muscles,
    topLifts,
    prs: prRows.slice(0, LIFTING_REPORT_MAX_PRS),
    recentWorkouts,
  };
}

/** The most-trained loaded lifts, by working sets, with their e1RM over the range. */
function topLiftsOf(
  sets: readonly LiftingReportSet[],
  exercises: ReadonlyMap<string, LiftingReportExercise>,
  showRpe: boolean,
  timeZone: string | undefined,
): LiftingReportLift[] {
  const byExercise = new Map<string, LiftingReportSet[]>();
  for (const set of sets) {
    if (set.weight == null || set.reps == null || set.weight <= 0 || set.reps <= 0) continue;
    const list = byExercise.get(set.exerciseId);
    if (list) list.push(set);
    else byExercise.set(set.exerciseId, [set]);
  }

  return [...byExercise.entries()]
    .map(([exerciseId, liftSets]) => {
      // Best e1RM per workout, in workout order (sets are already oldest first).
      const perWorkout = new Map<string, { date: string; e1rm: number }>();
      let best = { e1rm: 0, weight: 0, reps: 0, date: "" };
      const rpes: number[] = [];
      for (const set of liftSets) {
        const e1rm = estimateOneRepMax(set.weight as number, set.reps as number);
        const date = dayKey(set.completedAt, timeZone);
        const point = perWorkout.get(set.sessionId);
        if (!point || e1rm > point.e1rm) perWorkout.set(set.sessionId, { date, e1rm });
        if (e1rm > best.e1rm) {
          best = { e1rm, weight: set.weight as number, reps: set.reps as number, date };
        }
        if (set.rpe != null && set.rpe > 0) rpes.push(set.rpe);
      }
      const series = [...perWorkout.values()].map((point) => ({
        date: point.date,
        e1rm: round(point.e1rm),
      }));
      const firstE1rm = series[0]?.e1rm ?? 0;
      const lastE1rm = series[series.length - 1]?.e1rm ?? 0;
      return {
        exerciseId,
        name: nameOf(exercises.get(exerciseId)),
        sets: liftSets.length,
        workouts: series.length,
        firstE1rm,
        lastE1rm,
        bestE1rm: round(best.e1rm),
        change: round(lastE1rm - firstE1rm),
        best: { weight: best.weight, reps: best.reps, date: best.date },
        averageRpe:
          showRpe && rpes.length > 0
            ? round(rpes.reduce((sum, rpe) => sum + rpe, 0) / rpes.length)
            : null,
        series,
      };
    })
    .sort((a, b) => b.sets - a.sets || b.bestE1rm - a.bestE1rm || a.name.localeCompare(b.name))
    .slice(0, LIFTING_REPORT_TOP_LIFTS);
}
