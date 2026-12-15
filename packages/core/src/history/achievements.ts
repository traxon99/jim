import { type DistanceUnit, distanceUnitFor } from "../cardio/format";
import { type CardioKind, METERS_PER_UNIT } from "../cardio/kind";
import { tierForOneRepMax } from "../strength-standards/lookup";
import {
  STRENGTH_STANDARD_TIERS,
  type StandardLift,
  type StrengthProfile,
  type StrengthStandardTier,
} from "../strength-standards/types";
import { addWeeks, startOfWeek } from "./week-grouping";

/*
 * Achievements and training streaks (issue #253). Nothing here is stored:
 * every badge is re-derived from history on each read, in the spirit of
 * ADR-016, so deleting a workout (or editing a set) recalculates them with
 * no bookkeeping, and they work offline off IndexedDB like every other view.
 */

// ---------------------------------------------------------------------------
// Weekly streak
// ---------------------------------------------------------------------------

export interface StreakProgram {
  mode: "sequence" | "weekly";
  /** `routineId: null` is a rest day (issue #366), which plans no workout. */
  items: readonly { routineId?: string | null; weekday: number | null; deletedAt: Date | null }[];
}

/**
 * How many workouts a week keeps the streak alive. A weekly program plans
 * one workout per scheduled weekday; a rotating sequence has no calendar,
 * so its cycle length (capped at a week) stands in for it. With no active
 * program, any one workout a week counts — the streak is about showing up,
 * not punishing rest days.
 */
export function weeklyStreakTarget(program: StreakProgram | null): number {
  if (!program) return 1;
  const items = program.items.filter((item) => !item.deletedAt && item.routineId !== null);
  if (program.mode === "weekly") {
    const weekdays = new Set(items.flatMap((item) => (item.weekday == null ? [] : [item.weekday])));
    return Math.max(1, weekdays.size);
  }
  return Math.min(7, Math.max(1, items.length));
}

export interface TrainingStreak {
  /** Workouts a week needs to count toward the streak. */
  weeklyTarget: number;
  /** Consecutive weeks meeting the target, ending this week or last. */
  current: number;
  longest: number;
  /** Workouts so far in the current week. */
  thisWeek: number;
}

function nextWeek(week: Date, weekStart: number, timeZone?: string): Date {
  if (timeZone) return addWeeks(week, 1, weekStart, timeZone);
  // By calendar date rather than 7 × 24h, so a DST change can't drift it.
  return new Date(week.getFullYear(), week.getMonth(), week.getDate() + 7);
}

function previousWeek(week: Date, weekStart: number, timeZone?: string): Date {
  if (timeZone) return addWeeks(week, -1, weekStart, timeZone);
  return new Date(week.getFullYear(), week.getMonth(), week.getDate() - 7);
}

/**
 * Consecutive weeks (per the user's `weekStart`) with at least
 * `weeklyTarget` workouts. The current week is still in progress, so
 * falling short of it so far doesn't break the streak — it just isn't
 * counted until it's met.
 *
 * Weeks are in the device's own time zone, as on the phone. The server
 * passes the user's stored IANA `timeZone` instead (the /v1 API, #738).
 *
 * Each sick day (issue #779) lowers its week's target by one. A week that
 * meets the lowered target counts; a week sick enough to need no workout
 * and with none logged is excused: it neither counts nor breaks the streak.
 */
export function trainingStreak(
  workoutDates: readonly Date[],
  weeklyTarget: number,
  weekStart: number,
  now: Date,
  timeZone?: string,
  sickDates: readonly Date[] = [],
): TrainingStreak {
  const target = Math.max(1, weeklyTarget);
  const counts = new Map<number, number>();
  let earliest: Date | null = null;
  for (const date of workoutDates) {
    const key = startOfWeek(date, weekStart, timeZone).getTime();
    counts.set(key, (counts.get(key) ?? 0) + 1);
    if (!earliest || date < earliest) earliest = date;
  }
  const sickCounts = new Map<number, number>();
  for (const date of sickDates) {
    const key = startOfWeek(date, weekStart, timeZone).getTime();
    sickCounts.set(key, (sickCounts.get(key) ?? 0) + 1);
  }

  const thisWeekStart = startOfWeek(now, weekStart, timeZone);
  const countFor = (week: Date) => counts.get(week.getTime()) ?? 0;
  const weekStatus = (week: Date): "met" | "excused" | "missed" => {
    const needed = Math.max(0, target - (sickCounts.get(week.getTime()) ?? 0));
    if (countFor(week) >= Math.max(1, needed)) return "met";
    return needed === 0 ? "excused" : "missed";
  };

  let current = 0;
  let week =
    weekStatus(thisWeekStart) === "missed"
      ? previousWeek(thisWeekStart, weekStart, timeZone)
      : thisWeekStart;
  for (let status = weekStatus(week); status !== "missed"; status = weekStatus(week)) {
    if (status === "met") current += 1;
    week = previousWeek(week, weekStart, timeZone);
  }

  let longest = 0;
  if (earliest) {
    let run = 0;
    for (
      let cursor = startOfWeek(earliest, weekStart, timeZone);
      cursor.getTime() <= thisWeekStart.getTime();
      cursor = nextWeek(cursor, weekStart, timeZone)
    ) {
      const status = weekStatus(cursor);
      if (status === "met") run += 1;
      else if (status === "missed") run = 0;
      longest = Math.max(longest, run);
    }
  }

  return { weeklyTarget: target, current, longest, thisWeek: countFor(thisWeekStart) };
}

export type WeekSeal = "sealed" | "open" | "missed" | "excused";

/**
 * Each week's standing against the streak target, keyed by the week's start
 * (ms, per `weekStart`): the same rule as `trainingStreak`, for History's
 * calendar (issue #950), which fills a met week in as one sealed band.
 * `open` is the current week before it's met; a week with no workouts and
 * no sick days is absent (read it as missed).
 */
export function weekSeals(
  workoutDates: readonly Date[],
  weeklyTarget: number,
  weekStart: number,
  now: Date,
  sickDates: readonly Date[] = [],
): Map<number, { seal: WeekSeal; count: number; needed: number }> {
  const target = Math.max(1, weeklyTarget);
  const counts = new Map<number, number>();
  const sick = new Map<number, number>();
  for (const date of workoutDates) {
    const key = startOfWeek(date, weekStart).getTime();
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  for (const date of sickDates) {
    const key = startOfWeek(date, weekStart).getTime();
    sick.set(key, (sick.get(key) ?? 0) + 1);
  }
  const thisWeek = startOfWeek(now, weekStart).getTime();
  const out = new Map<number, { seal: WeekSeal; count: number; needed: number }>();
  for (const key of new Set([...counts.keys(), ...sick.keys(), thisWeek])) {
    if (key > thisWeek) continue; // a future sick day plans nothing to show yet
    const count = counts.get(key) ?? 0;
    const needed = Math.max(0, target - (sick.get(key) ?? 0));
    const met = count >= Math.max(1, needed);
    const seal: WeekSeal = met
      ? "sealed"
      : key === thisWeek
        ? "open"
        : needed === 0
          ? "excused"
          : "missed";
    out.set(key, { seal, count, needed: Math.max(1, needed) });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Milestones
// ---------------------------------------------------------------------------

export interface AchievementWorkout {
  sessionId: string;
  endedAt: Date;
}

/** One resolved, non-deleted working set from a finished, non-deleted workout. */
export interface AchievementSet {
  sessionId: string;
  completedAt: Date;
  weight: number | null;
  reps: number | null;
  /** Plate and bodyweight milestones only count barbell lifts. */
  barbell: boolean;
}

/** An estimated-1RM PR on one of the lifts with published strength standards. */
export interface AchievementStrengthRecord {
  lift: StandardLift;
  oneRepMax: number;
  achievedAt: Date;
  sessionId: string | null;
}

export interface AchievementInput {
  workouts: readonly AchievementWorkout[];
  sets: readonly AchievementSet[];
  units: "kg" | "lb";
  /** Current bodyweight in `units`; bodyweight milestones are skipped without it. */
  bodyweight: number | null;
  /** Null skips strength-standard milestones (the profile isn't filled in). */
  strengthProfile: StrengthProfile | null;
  /**
   * The bodyweight (in `units`) that applied on a date, from the weigh-in
   * history (issue #247). Badges judge each lift against it; without it, or
   * where it returns null, they fall back to the current bodyweight.
   */
  bodyweightOn?: (date: Date) => number | null;
  strengthRecords: readonly AchievementStrengthRecord[];
  /** Finished cardio sets (issue #872); cardio badges are skipped without them. */
  cardioSets?: readonly AchievementCardioSet[];
}

/** One resolved, non-deleted cardio set from a finished, non-deleted workout. */
export interface AchievementCardioSet {
  sessionId: string;
  /** Groups a workout's sets of one exercise, for rounds in a workout. */
  groupId: string;
  completedAt: Date;
  kind: CardioKind;
  /** Null for time-only cardio. */
  meters: number | null;
  durationSeconds: number | null;
}

export type AchievementCategory =
  | "workouts"
  | "volume"
  | "plates"
  | "bodyweight"
  | "strength"
  | "cardio";

export interface Achievement {
  id: string;
  category: AchievementCategory;
  title: string;
  description: string;
  /** When it was earned; null while it's still ahead. */
  achievedAt: Date | null;
  /** The workout it was earned in, when there is one. */
  sessionId: string | null;
  /** How close an unearned count-based milestone is. */
  progress: { current: number; target: number } | null;
  /** The cardio kind a cardio badge belongs to (issue #872), for its color and icon. */
  sport?: CardioKind;
}

const WORKOUT_MILESTONES = [1, 10, 25, 50, 100, 250, 500, 1000] as const;
const VOLUME_MILESTONES = [10_000, 100_000, 500_000, 1_000_000, 5_000_000] as const;
/** Plates per side on a standard bar: 20 kg / 45 lb bar and plates. */
const PLATE_MILESTONES = [1, 2, 3, 4] as const;
const BODYWEIGHT_MULTIPLES = [1, 1.5, 2] as const;

const PLATE_WEIGHT = { kg: 20, lb: 45 } as const;

/** Total bar load for `plates` plates a side — 60 kg / 135 lb for one. */
export function plateLoad(plates: number, units: "kg" | "lb"): number {
  return PLATE_WEIGHT[units] * (1 + 2 * plates);
}

/**
 * Whole plates a side a barbell load represents (0 below one plate), for
 * the PR page's plate medals (issue #237).
 */
export function platesPerSide(load: number, units: "kg" | "lb"): number {
  const plates = Math.floor((load / PLATE_WEIGHT[units] - 1) / 2 + 1e-9);
  return Math.max(0, plates);
}

function compactNumber(value: number): string {
  if (value >= 1_000_000) return `${value / 1_000_000}M`;
  if (value >= 1_000) return `${value / 1_000}k`;
  return String(value);
}

const TIER_TITLES: Record<StrengthStandardTier, string> = {
  beginner: "Beginner",
  novice: "Novice",
  intermediate: "Intermediate",
  advanced: "Advanced",
  elite: "Elite",
};

function byTime<T>(items: readonly T[], getDate: (item: T) => Date): T[] {
  return [...items].sort((a, b) => getDate(a).getTime() - getDate(b).getTime());
}

/** The first set, oldest first, that passes `test`. */
function firstSet(
  sets: readonly AchievementSet[],
  test: (set: AchievementSet) => boolean,
): AchievementSet | null {
  return sets.find(test) ?? null;
}

function setVolume(set: AchievementSet): number {
  if (set.weight == null || set.reps == null || set.weight <= 0 || set.reps <= 0) return 0;
  return set.weight * set.reps;
}

function liftedAtLeast(load: number) {
  return (set: AchievementSet) =>
    set.barbell && set.weight != null && set.weight >= load && (set.reps ?? 0) > 0;
}

/**
 * Every milestone, earned or not, in a stable display order (category,
 * then difficulty). Returns an empty list for someone with no finished
 * workouts, so a brand-new user isn't shown a wall of locked badges.
 */
export function deriveAchievements(input: AchievementInput): Achievement[] {
  if (input.workouts.length === 0) return [];

  const achievements: Achievement[] = [];
  const workouts = byTime(input.workouts, (workout) => workout.endedAt);
  const sets = byTime(input.sets, (set) => set.completedAt);

  for (const count of WORKOUT_MILESTONES) {
    const workout = workouts[count - 1];
    achievements.push({
      id: `workouts-${count}`,
      category: "workouts",
      title: count === 1 ? "First workout" : `${count} workouts`,
      description:
        count === 1 ? "Finish your first workout" : `Finish ${count.toLocaleString()} workouts`,
      achievedAt: workout?.endedAt ?? null,
      sessionId: workout?.sessionId ?? null,
      progress: workout ? null : { current: workouts.length, target: count },
    });
  }

  let runningVolume = 0;
  const volumeCrossings = new Map<number, AchievementSet>();
  for (const set of sets) {
    runningVolume += setVolume(set);
    for (const milestone of VOLUME_MILESTONES) {
      if (runningVolume >= milestone && !volumeCrossings.has(milestone)) {
        volumeCrossings.set(milestone, set);
      }
    }
  }
  for (const milestone of VOLUME_MILESTONES) {
    const set = volumeCrossings.get(milestone);
    achievements.push({
      id: `volume-${milestone}`,
      category: "volume",
      title: `${compactNumber(milestone)} ${input.units} lifted`,
      description: `Lift ${milestone.toLocaleString()} ${input.units} in total`,
      achievedAt: set?.completedAt ?? null,
      sessionId: set?.sessionId ?? null,
      progress: set ? null : { current: Math.round(runningVolume), target: milestone },
    });
  }

  for (const plates of PLATE_MILESTONES) {
    const load = plateLoad(plates, input.units);
    const set = firstSet(sets, liftedAtLeast(load));
    achievements.push({
      id: `plates-${plates}`,
      category: "plates",
      title: plates === 1 ? "One plate" : `${plates} plates`,
      description: `Lift ${load} ${input.units} on a barbell`,
      achievedAt: set?.completedAt ?? null,
      sessionId: set?.sessionId ?? null,
      progress: null,
    });
  }

  const bodyweightOn = (date: Date, fallback: number): number => {
    const dated = input.bodyweightOn?.(date);
    return dated != null && Number.isFinite(dated) && dated > 0 ? dated : fallback;
  };

  if (input.bodyweight != null && input.bodyweight > 0) {
    const current = input.bodyweight;
    for (const multiple of BODYWEIGHT_MULTIPLES) {
      const set = firstSet(sets, (candidate) =>
        liftedAtLeast(bodyweightOn(candidate.completedAt, current) * multiple)(candidate),
      );
      achievements.push({
        id: `bodyweight-${multiple}`,
        category: "bodyweight",
        title: multiple === 1 ? "Bodyweight lift" : `${multiple}× bodyweight`,
        description:
          multiple === 1
            ? "Lift your bodyweight on a barbell"
            : `Lift ${multiple}× your bodyweight on a barbell`,
        achievedAt: set?.completedAt ?? null,
        sessionId: set?.sessionId ?? null,
        progress: null,
      });
    }
  }

  if (input.strengthProfile) {
    const profile = input.strengthProfile;
    const records = byTime(input.strengthRecords, (record) => record.achievedAt).map((record) => {
      const tier = tierForOneRepMax(record.lift, record.oneRepMax, {
        ...profile,
        bodyweight: bodyweightOn(record.achievedAt, profile.bodyweight),
      });
      return { record, tierIndex: tier ? STRENGTH_STANDARD_TIERS.indexOf(tier) : -1 };
    });
    STRENGTH_STANDARD_TIERS.forEach((tier, index) => {
      const hit = records.find((entry) => entry.tierIndex >= index)?.record ?? null;
      achievements.push({
        id: `strength-${tier}`,
        category: "strength",
        title: `${TIER_TITLES[tier]} lifter`,
        description: `Reach the ${TIER_TITLES[tier].toLowerCase()} strength standard on a main lift`,
        achievedAt: hit?.achievedAt ?? null,
        sessionId: hit?.sessionId ?? null,
        progress: null,
      });
    });
  }

  achievements.push(...cardioAchievements(input.cardioSets ?? [], distanceUnitFor(input.units)));

  return achievements;
}

// ---------------------------------------------------------------------------
// Cardio (issue #872)
// ---------------------------------------------------------------------------

type CardioMilestone =
  /** One set at least this far. */
  | { type: "single"; id: string; title: string; description: string; meters: number }
  /** This far in total; progress counts in `per` meters (a mile, a km, a meter). */
  | { type: "total"; id: string; title: string; description: string; meters: number; per: number }
  /** This many seconds in total. */
  | { type: "time"; id: string; title: string; description: string; seconds: number }
  /** This many rounds in one workout. */
  | { type: "rounds"; id: string; title: string; description: string; rounds: number };

const MILE = 1609.344;

function unitTotals(
  kind: string,
  verb: string,
  unit: DistanceUnit,
  amounts: readonly number[],
): CardioMilestone[] {
  return amounts.map((amount) => ({
    type: "total" as const,
    id: `${kind}-total-${amount}${unit}`,
    title: `${amount.toLocaleString()} ${unit === "mi" ? "miles" : "km"} ${verb}`,
    description: `${verb[0]?.toUpperCase()}${verb.slice(1)} ${amount.toLocaleString()} ${unit} in total`,
    meters: amount * METERS_PER_UNIT[unit],
    per: METERS_PER_UNIT[unit],
  }));
}

function cardioMilestones(kind: CardioKind, unit: DistanceUnit): CardioMilestone[] {
  switch (kind) {
    case "run":
      return [
        {
          type: "single",
          id: "run-5k",
          title: "First 5K",
          description: "Run 5 km in one go",
          meters: 5000,
        },
        {
          type: "single",
          id: "run-10k",
          title: "First 10K",
          description: "Run 10 km in one go",
          meters: 10_000,
        },
        {
          type: "single",
          id: "run-half",
          title: "Half marathon",
          description: "Run 21.1 km in one go",
          meters: 21_097.5,
        },
        {
          type: "single",
          id: "run-marathon",
          title: "Marathon",
          description: "Run 42.2 km in one go",
          meters: 42_195,
        },
        ...unitTotals("run", "run", unit, [50, 100, 500, 1000]),
      ];
    case "walk":
      return unitTotals("walk", "walked", unit, [50, 100, 500]);
    case "ride":
      return [
        unit === "mi"
          ? {
              type: "single",
              id: "ride-25mi",
              title: "25-mile ride",
              description: "Ride 25 miles in one go",
              meters: 25 * MILE,
            }
          : {
              type: "single",
              id: "ride-40k",
              title: "40 km ride",
              description: "Ride 40 km in one go",
              meters: 40_000,
            },
        {
          type: "single",
          id: "ride-100k",
          title: "Metric century",
          description: "Ride 100 km in one go",
          meters: 100_000,
        },
        {
          type: "single",
          id: "ride-century",
          title: "Century ride",
          description: "Ride 100 miles in one go",
          meters: 100 * MILE,
        },
        ...unitTotals("ride", "ridden", unit, [500, 1000, 5000]),
      ];
    case "row":
    case "ski": {
      const verb = kind === "row" ? "rowed" : "skied";
      return [
        {
          type: "single",
          id: `${kind}-2k`,
          title: kind === "row" ? "First 2K row" : "First 2K ski",
          description: "2,000 m in one go",
          meters: 2000,
        },
        ...[100_000, 500_000, 1_000_000].map((meters) => ({
          type: "total" as const,
          id: `${kind}-total-${meters}m`,
          title: `${meters.toLocaleString()} m ${verb}`,
          description: `${meters.toLocaleString()} m ${verb} in total`,
          meters,
          per: 1,
        })),
      ];
    }
    case "swim":
      return [
        {
          type: "single",
          id: "swim-1k",
          title: "1 km swim",
          description: "Swim 1,000 m in one go",
          meters: 1000,
        },
        {
          type: "single",
          id: "swim-1500",
          title: "1,500 m swim",
          description: "Swim 1,500 m in one go",
          meters: 1500,
        },
        ...[10_000, 50_000, 100_000].map((meters) => ({
          type: "total" as const,
          id: `swim-total-${meters}m`,
          title: `${meters / 1000} km swum`,
          description: `Swim ${meters / 1000} km in total`,
          meters,
          per: 1000,
        })),
      ];
    case "stairs":
      return [5, 10, 25].map((hours) => ({
        type: "time" as const,
        id: `stairs-${hours}h`,
        title: `${hours} hours climbed`,
        description: `Climb for ${hours} hours in total`,
        seconds: hours * 3600,
      }));
    case "boxing":
      return [6, 12].map((rounds) => ({
        type: "rounds" as const,
        id: `boxing-${rounds}-rounds`,
        title: `${rounds} rounds`,
        description: `Box ${rounds} rounds in one workout`,
        rounds,
      }));
    case "rope":
      return [1, 5].map((hours) => ({
        type: "time" as const,
        id: `rope-${hours}h`,
        title: hours === 1 ? "1 hour skipped" : `${hours} hours skipped`,
        description: `Jump rope for ${hours} ${hours === 1 ? "hour" : "hours"} in total`,
        seconds: hours * 3600,
      }));
    default:
      return [];
  }
}

const CARDIO_KIND_ORDER: readonly CardioKind[] = [
  "run",
  "walk",
  "ride",
  "row",
  "ski",
  "swim",
  "elliptical",
  "stairs",
  "boxing",
  "rope",
  "other",
];

const CARDIO_HOURS = [10, 50, 100] as const;

/**
 * Cardio badges (issue #872): firsts at a distance, distance or time totals
 * per kind, rounds in a workout for bag work, and hours of cardio overall.
 * Only kinds someone has logged get badges, so a runner isn't shown a shelf
 * of locked swim badges.
 */
function cardioAchievements(
  cardioSets: readonly AchievementCardioSet[],
  unit: DistanceUnit,
): Achievement[] {
  if (cardioSets.length === 0) return [];
  const sets = byTime(cardioSets, (set) => set.completedAt);
  const achievements: Achievement[] = [];
  const kinds = CARDIO_KIND_ORDER.filter((kind) => sets.some((set) => set.kind === kind));
  for (const kind of kinds) {
    const own = sets.filter((set) => set.kind === kind);
    for (const milestone of cardioMilestones(kind, unit)) {
      let hit: AchievementCardioSet | null = null;
      let current = 0;
      let target = 0;
      if (milestone.type === "single") {
        hit = own.find((set) => (set.meters ?? 0) >= milestone.meters * 0.995) ?? null;
      } else if (milestone.type === "total" || milestone.type === "time") {
        target = milestone.type === "total" ? milestone.meters : milestone.seconds;
        for (const set of own) {
          current += milestone.type === "total" ? (set.meters ?? 0) : (set.durationSeconds ?? 0);
          if (!hit && current >= target) hit = set;
        }
      } else {
        const counts = new Map<string, number>();
        for (const set of own) {
          const count = (counts.get(set.groupId) ?? 0) + 1;
          counts.set(set.groupId, count);
          if (!hit && count >= milestone.rounds) hit = set;
        }
      }
      let progress: Achievement["progress"] = null;
      if (!hit && milestone.type === "total") {
        progress = {
          current: Math.floor(current / milestone.per),
          target: Math.round(target / milestone.per),
        };
      } else if (!hit && milestone.type === "time") {
        progress = { current: Math.floor(current / 3600), target: target / 3600 };
      }
      achievements.push({
        id: `cardio-${milestone.id}`,
        category: "cardio",
        title: milestone.title,
        description: milestone.description,
        achievedAt: hit?.completedAt ?? null,
        sessionId: hit?.sessionId ?? null,
        progress,
        sport: kind,
      });
    }
  }
  let seconds = 0;
  const hourHits = new Map<number, AchievementCardioSet>();
  for (const set of sets) {
    seconds += set.durationSeconds ?? 0;
    for (const hours of CARDIO_HOURS) {
      if (seconds >= hours * 3600 && !hourHits.has(hours)) hourHits.set(hours, set);
    }
  }
  for (const hours of CARDIO_HOURS) {
    const hit = hourHits.get(hours);
    achievements.push({
      id: `cardio-hours-${hours}`,
      category: "cardio",
      title: `${hours} hours of cardio`,
      description: `Log ${hours} hours of cardio`,
      achievedAt: hit?.completedAt ?? null,
      sessionId: hit?.sessionId ?? null,
      progress: hit ? null : { current: Math.floor(seconds / 3600), target: hours },
      sport: "other",
    });
  }
  return achievements;
}

/** Achievements earned in one workout — what the session summary celebrates. */
export function achievementsEarnedInSession(
  achievements: readonly Achievement[],
  sessionId: string,
): Achievement[] {
  return achievements.filter(
    (achievement) => achievement.achievedAt && achievement.sessionId === sessionId,
  );
}
