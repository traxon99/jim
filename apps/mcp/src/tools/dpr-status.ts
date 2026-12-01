import {
  DPR_DELOAD_WEEK_DAYS,
  type DprBlockInfo,
  type DprPresetName,
  type DprSourceRows,
  type ExercisePreferenceRowLike,
  type ExperienceLevel,
  type IncrementOverrides,
  type InjuryLike,
  type LiftTier,
  applyDprProfiles,
  blockEffectiveEnd,
  blockHasEnded,
  buildDprSnapshot,
  buildExercisePreferenceMap,
  buildProfileContext,
  callForLift,
  computeRotation,
  currentBlockOf,
  dayKey,
  goalProgramOf,
  injuryLimit,
  injuryPrpEffect,
  isValidTimeZone,
  liftDecisionLog,
  liftProgress,
  liftRepRanges,
  liftTier,
  markInjuredHistory,
  parseRotationConfig,
  parseTierOverrides,
  programDprGoal,
  resolveLiftTier,
  rotationSessions,
  sickDayKeys,
} from "@jim/core";
import {
  dprBlockLifts,
  dprBlocks,
  exercisePreferences,
  exercises,
  injuries,
  programs,
  routineExercises,
  routines,
  sessionExercises,
  sessions,
  sets,
  sickDays,
  users,
} from "@jim/db";
import { eq, inArray } from "drizzle-orm";
import type { UserContext } from "../context.js";
import { withUser } from "../context.js";

const RECENT_DECISIONS = 5;

export interface DprStatusInput {
  user: {
    units: "lb" | "kg";
    dprEnabled: boolean;
    dprAggressiveness: DprPresetName;
    dprExperience: ExperienceLevel | null;
    dprEquipmentIncrements: Record<string, Record<string, number>>;
    dprDefaultRepLow: number;
    dprDefaultRepHigh: number;
    /** Plate sizes, so barbell steps stay loadable (issue #496). */
    availablePlates?: readonly (number | string)[];
    /** Off, injuries are tracking only and PRP ignores them (issue #731). */
    injuriesAffectPrp?: boolean;
    /** Per-lift tier overrides, by exercise id (issue #907). */
    dprTierOverrides?: Record<string, LiftTier>;
    /** PRP's rotation config (issue #910): manual count, pins and skips. */
    dprRotation?: unknown;
    /** 0 = Sunday … 6 = Saturday, where the rotation's weeks start. */
    weekStart?: number;
  };
  /** Programs, for the PRP goal of the block's (else the active) program (issue #907). */
  programs?: readonly {
    id: string;
    name: string;
    isActive: boolean;
    dprGoal?: string | null;
    deletedAt: Date | null;
  }[];
  blocks: readonly (DprBlockInfo & {
    id: string;
    programId?: string | null;
    aggressiveness: DprPresetName;
    experience: ExperienceLevel;
    deletedAt: Date | null;
  })[];
  lifts: readonly {
    blockId: string;
    exerciseId: string;
    position: number;
    baselineE1rm: string | null;
    goalE1rm: string | null;
    deletedAt: Date | null;
  }[];
  exercises: readonly {
    id: string;
    name: string;
    slug?: string;
    equipment: string | null;
    mechanic?: "compound" | "isolation" | null;
    category?: "strength" | "warmup" | "cardio" | null;
    primaryMuscles?: readonly string[];
    secondaryMuscles?: readonly string[];
  }[];
  rows: DprSourceRows;
  /** Live injuries (issue #627): a primary hit makes a lift's call a light day, then EASE. */
  injuries?: readonly InjuryLike[];
  /** Like / Dislike rows (issue #795): a disliked lift is never pushed, a liked one earns more credit. */
  preferences?: readonly ExercisePreferenceRowLike[];
  /** The user's IANA zone, for which day a session and an injury fall on. */
  timeZone?: string | null;
  now: Date;
}

function numberOrNull(value: string | null): number | null {
  return value === null ? null : Number(value);
}

/** A lift's tier (issue #907): the one PRP uses, what was inferred, and any override. */
function liftTierInfo(
  exercise: DprStatusInput["exercises"][number] | undefined,
  override: LiftTier | undefined,
) {
  const inferred = exercise ? liftTier(exercise) : null;
  return { tier: override ?? inferred, inferred, override: override ?? null };
}

const round = (n: number | null) => (n === null ? null : Math.round(n * 100) / 100);

/**
 * The same DPR picture the web app's /progression page shows (issue #218),
 * computed with the same pure @jim/core functions from the same rows.
 */
export function dprStatusFromRows(input: DprStatusInput) {
  const { user, now } = input;
  const defaultRange = { low: user.dprDefaultRepLow, high: user.dprDefaultRepHigh };
  const settings = {
    units: user.units,
    aggressiveness: user.dprAggressiveness,
    increments: user.dprEquipmentIncrements as IncrementOverrides,
    defaultRange,
    plates: user.availablePlates,
    experience: user.dprExperience,
  };
  const block = currentBlockOf(input.blocks);
  const exerciseById = new Map(input.exercises.map((e) => [e.id, e]));
  const zone = input.timeZone && isValidTimeZone(input.timeZone) ? input.timeZone : "UTC";
  const dayKeyOf = (date: Date) => dayKey(date, zone);
  const injuryRows =
    user.injuriesAffectPrp === false
      ? []
      : (input.injuries ?? []).filter((injury) => !injury.deletedAt);
  const musclesOf = (id: string) => {
    const exercise = exerciseById.get(id);
    return exercise
      ? {
          primaryMuscles: exercise.primaryMuscles ?? [],
          secondaryMuscles: exercise.secondaryMuscles ?? [],
        }
      : undefined;
  };
  const goalProgram = goalProgramOf(input.programs ?? [], block?.programId);
  const tierOverrides = parseTierOverrides(user.dprTierOverrides);

  // As on the phone: sessions logged while injured count as light days, and
  // each lift runs its tier × goal profile (issue #908).
  const built = buildDprSnapshot(input.rows, defaultRange);
  const snapshot = applyDprProfiles(
    {
      ...built,
      history: [...markInjuredHistory(built.history, injuryRows, musclesOf, dayKeyOf)],
    },
    buildProfileContext({
      exercises: input.exercises,
      overrides: tierOverrides,
      goal: programDprGoal(goalProgram),
    }),
  );

  const lifts = block
    ? input.lifts
        .filter((lift) => lift.blockId === block.id && !lift.deletedAt)
        .sort((a, b) => a.position - b.position)
    : [];
  const liftIds = lifts.map((lift) => lift.exerciseId);

  // This week's pushed and held lifts (issue #910), replayed from the block's start.
  const preferenceMap = buildExercisePreferenceMap(input.preferences ?? []);
  const rotation = block
    ? computeRotation({
        lifts: lifts.flatMap((lift) => {
          const exercise = exerciseById.get(lift.exerciseId);
          if (!exercise) return [];
          return [
            {
              ...exercise,
              tier: resolveLiftTier(exercise, tierOverrides),
              preference: exercise.slug ? (preferenceMap.get(exercise.slug) ?? null) : null,
            },
          ];
        }),
        sessions: rotationSessions(snapshot.history, dayKeyOf),
        injuries: injuryRows,
        sickDays: sickDayKeys(input.rows.sickDays ?? []),
        level: block.experience,
        config: parseRotationConfig(user.dprRotation),
        startDay: dayKeyOf(block.startedAt),
        today: dayKeyOf(now),
        weekStart: user.weekStart ?? 0,
        deloadFrom:
          block.status === "deload"
            ? dayKeyOf(
                new Date(block.endsAt.getTime() - DPR_DELOAD_WEEK_DAYS * 24 * 60 * 60 * 1000),
              )
            : null,
      })
    : null;
  const rotationOf = new Map(rotation?.lifts.map((lift) => [lift.exerciseId, lift]));

  return {
    enabled: user.dprEnabled,
    preset: user.dprAggressiveness,
    // What the program trains for (issue #907): the running block's program, else the active one.
    goal: {
      goal: programDprGoal(goalProgram),
      program: goalProgram && { id: goalProgram.id, name: goalProgram.name },
    },
    experience: user.dprExperience,
    units: user.units,
    block: block && {
      startedAt: block.startedAt.toISOString(),
      weeks: block.weeks,
      endsAt: block.endsAt.toISOString(),
      effectiveEndsAt: blockEffectiveEnd(block, snapshot, liftIds, now).toISOString(),
      status: block.status,
      ended: blockHasEnded(block, snapshot, liftIds, now),
      goalsSetFor: { preset: block.aggressiveness, experience: block.experience },
    },
    // Read-only for now: the calls don't change with it yet (issue #911 wires it in).
    rotation: rotation && {
      rotating: rotation.rotating,
      cadenceWeeks: rotation.cadenceWeeks,
      week: rotation.week,
      pushedCount: rotation.count,
      automatic: rotation.automatic,
    },
    lifts: lifts.map((lift) => {
      const exercise = exerciseById.get(lift.exerciseId);
      const rotationEntry = rotationOf.get(lift.exerciseId);
      const goal = {
        baselineE1rm: numberOrNull(lift.baselineE1rm),
        goalE1rm: numberOrNull(lift.goalE1rm),
      };
      const { decision, repRange, tempo, rpeCap, profile, e1rm, e1rmBand, uncertain } = callForLift(
        {
          snapshot,
          exerciseId: lift.exerciseId,
          equipment: exercise?.equipment,
          settings,
          block,
          injuryEffect: injuryPrpEffect({
            exerciseId: lift.exerciseId,
            exercise: musclesOf(lift.exerciseId),
            injuries: injuryRows,
            history: snapshot.history,
            today: dayKeyOf(now),
            dayKeyOf,
          }),
          injuryLimit: injuryLimit({
            exerciseId: lift.exerciseId,
            injuries: injuryRows,
            today: dayKeyOf(now),
            units: user.units,
          }),
          now,
        },
      );
      const progress = block
        ? liftProgress(snapshot, lift.exerciseId, block, goal, now)
        : { currentE1rm: null, status: null };
      const log = liftDecisionLog({
        snapshot,
        exerciseId: lift.exerciseId,
        equipment: exercise?.equipment,
        settings,
        now,
      });
      return {
        exercise: { id: lift.exerciseId, name: exercise?.name ?? null },
        tier: liftTierInfo(exercise, tierOverrides[lift.exerciseId]),
        // Pushed (UP-eligible) or held this week, why, and its credit (issue #910).
        rotation: rotationEntry
          ? {
              pushed: rotationEntry.pushed,
              reason: rotationEntry.reason,
              credit: rotationEntry.credit,
            }
          : null,
        repRanges: liftRepRanges(snapshot, lift.exerciseId),
        nextCall: {
          call: decision.call,
          weight: decision.weight,
          targetReps: decision.targetReps,
          // The RPE to stay at or under, as the app's "Target: … @ RPE 8" (issue #712).
          targetRpe: rpeCap,
          reason: decision.reason,
          repRange,
          // The tempo the call's history is keyed on (issue #916); null for none.
          tempo,
          // The tier × goal rules the call was made on (issue #908).
          profile: profile && {
            name: profile.name,
            mode: profile.mode,
            defaultRepRange: profile.repRange,
            backoffPct: profile.backoffPct,
          },
          // The lift's personal e1RM estimate at this tempo, its 80% band, and
          // whether the band is too wide to trust (issue #909).
          e1rm: round(e1rm),
          e1rmBand: e1rmBand && { low: round(e1rmBand.low), high: round(e1rmBand.high) },
          uncertain,
        },
        e1rm: {
          baseline: round(goal.baselineE1rm),
          current: round(progress.currentE1rm),
          goal: round(goal.goalE1rm),
        },
        status: progress.status,
        recentDecisions: log.slice(0, RECENT_DECISIONS).map((entry) => ({
          after: entry.sessionDate.toISOString(),
          repRange: entry.repRange,
          tempo: entry.tempo,
          call: entry.decision.call,
          from: entry.decision.previousWeight,
          weight: entry.decision.weight,
          reason: entry.decision.reason,
        })),
      };
    }),
  };
}

/** Read-only: loads the user's DPR config and history under RLS, writes nothing. */
export async function dprStatus(context: UserContext) {
  return withUser(context, async (tx) => {
    const [user] = await tx.select().from(users).where(eq(users.id, context.userId));
    if (!user) throw new Error("No settings row for this user yet — open Jim once first.");

    // One transaction, so one query at a time.
    const blockRows = await tx.select().from(dprBlocks);
    const liftRows = await tx.select().from(dprBlockLifts);
    const sessionRows = await tx.select().from(sessions);
    const sessionExerciseRows = await tx.select().from(sessionExercises);
    const setRows = await tx.select().from(sets);
    const routineRows = await tx.select().from(routines);
    const itemRows = await tx.select().from(routineExercises);
    const injuryRows = await tx.select().from(injuries);
    const sickDayRows = await tx.select().from(sickDays);
    const programRows = await tx.select().from(programs);
    const preferenceRows = await tx.select().from(exercisePreferences);
    const exerciseIds = [...new Set(liftRows.map((lift) => lift.exerciseId))];
    const exerciseRows = exerciseIds.length
      ? await tx
          .select({
            id: exercises.id,
            name: exercises.name,
            slug: exercises.slug,
            equipment: exercises.equipment,
            mechanic: exercises.mechanic,
            category: exercises.category,
            primaryMuscles: exercises.primaryMuscles,
            secondaryMuscles: exercises.secondaryMuscles,
          })
          .from(exercises)
          .where(inArray(exercises.id, exerciseIds))
      : [];

    return dprStatusFromRows({
      user,
      blocks: blockRows,
      lifts: liftRows,
      programs: programRows,
      exercises: exerciseRows,
      rows: {
        sessions: sessionRows,
        sessionExercises: sessionExerciseRows,
        sets: setRows,
        routines: routineRows,
        routineExercises: itemRows,
        sickDays: sickDayRows,
      },
      injuries: injuryRows,
      preferences: preferenceRows,
      timeZone: user.timeZone,
      now: new Date(),
    });
  });
}
