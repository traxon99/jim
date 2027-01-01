import {
  DELOAD_SETS_KEPT,
  type DprBlockInfo,
  type DprPresetName,
  type DprSourceRows,
  type ExercisePreferenceRowLike,
  type ExperienceLevel,
  type IncrementOverrides,
  type InjuryLike,
  type LiftTier,
  type PlateauExercise,
  activePlateauStep,
  applyDprProfiles,
  applyPlateauRanges,
  blockDeloads,
  blockEffectiveEnd,
  blockHasEnded,
  blockLiftGoal,
  blockRotation,
  blockStallSignals,
  blockWeekNumber,
  blockWeeksOf,
  buildDprSnapshot,
  buildExercisePreferenceMap,
  buildProfileContext,
  callForLift,
  currentBlockOf,
  dayKey,
  goalProgramOf,
  injuryLimit,
  injuryPrpEffect,
  isRollingPhase,
  isRunningPhase,
  isValidTimeZone,
  liftDecisionLog,
  liftProgress,
  liftRepRanges,
  liftTier,
  markInjuredHistory,
  parseMachineSteps,
  parsePlateauConfig,
  parseRotationConfig,
  parseTierOverrides,
  phaseForecastDate,
  plateauCallFor,
  plateauStepEnd,
  plateauSuggestion,
  programDprGoal,
  rotationHolds,
  stepSize,
} from "@jim/core";
import {
  type DbOrTx,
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
import { and, eq, inArray } from "drizzle-orm";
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
    /** Corrections to learned machine steps, by exercise and gym (issue #852). */
    machineSteps?: unknown;
    /** PRP's rotation config (issue #910): manual count, pins and skips. */
    dprRotation?: unknown;
    /** 0 = Sunday … 6 = Saturday, where the rotation's weeks start. */
    weekStart?: number;
    /** PRP's plateau ladder (issue #914): accepted rungs and "Not now"s. */
    dprPlateau?: unknown;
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
  /**
   * Strength exercises the user can pick from, for the plateau ladder's
   * variant rung (issue #914); absent, no variant is suggested.
   */
  catalog?: readonly PlateauExercise[];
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
    machineSteps: parseMachineSteps(user.machineSteps),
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
  const plateauConfig = parsePlateauConfig(user.dprPlateau);
  const today = dayKeyOf(now);
  // A range rung's sessions are keyed on its range (issue #914).
  const profiled = applyDprProfiles(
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
  const snapshot = applyPlateauRanges(profiled, plateauConfig, dayKeyOf);

  const lifts = block
    ? input.lifts
        .filter((lift) => lift.blockId === block.id && !lift.deletedAt)
        .sort((a, b) => a.position - b.position)
    : [];
  const liftIds = lifts.map((lift) => lift.exerciseId);

  // This week's pushed and held lifts (issues #910, #911), replayed from the block's start.
  const rotationFor = (deloadWeeks?: readonly string[]) =>
    block
      ? blockRotation({
          block,
          liftIds,
          exercises: exerciseById,
          tierOverrides,
          preferences: input.preferences,
          history: snapshot.history,
          injuries: injuryRows,
          sickDays: input.rows.sickDays,
          config: user.dprRotation,
          weekStart: user.weekStart,
          deloadWeeks,
          dayKeyOf,
          now,
        })
      : null;
  // Deload weeks (issue #915), judged on the rotation without them, as in the app.
  const baseRotation = rotationFor();
  const deload = block
    ? blockDeloads({
        block,
        liftIds,
        snapshot,
        settings,
        rotation: baseRotation,
        weekStart: user.weekStart,
        dayKeyOf,
        now,
      })
    : null;
  const rotation =
    deload && deload.weeks.length > 0
      ? rotationFor(deload.weeks.map((week) => week.week))
      : baseRotation;
  const rotationConfig = parseRotationConfig(user.dprRotation);
  const catalog = input.catalog ?? [];
  const catalogById = new Map(catalog.map((exercise) => [exercise.id, exercise]));
  const preferenceMap = buildExercisePreferenceMap(input.preferences ?? []);
  const trained = new Set(snapshot.usageRows.map((row) => row.exerciseId));
  const rotationOf = new Map(rotation?.lifts.map((lift) => [lift.exerciseId, lift]));

  // Stalled and fatigued lifts, and the lifter's fatigue flag (issue #913).
  const stalls = blockStallSignals({
    block,
    liftIds,
    snapshot,
    settings,
    rotation,
    weekStart: user.weekStart,
    dayKeyOf,
    now,
  });

  const runningPhase = block !== null && isRunningPhase(block);
  // A phase's goals are forecasts to its next deload week (issue #917).
  const forecastAt = phaseForecastDate(deload, now);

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
      // A rolling phase (issue #917) has no planned end until it is ended:
      // weeks is its weeks so far, endsAt null, and goals are forecasts to forecastAt.
      rolling: isRollingPhase(block),
      week: blockWeekNumber(block, now),
      weeks: blockWeeksOf(block, now),
      endsAt: runningPhase ? null : block.endsAt.toISOString(),
      effectiveEndsAt: runningPhase
        ? null
        : blockEffectiveEnd(block, snapshot, liftIds, now).toISOString(),
      forecastAt: runningPhase ? forecastAt.toISOString() : null,
      status: block.status,
      ended: blockHasEnded(block, snapshot, liftIds, now),
      goalsSetFor: { preset: block.aggressiveness, experience: block.experience },
    },
    // Pushed lifts get UP-eligible calls; held ones STAY (issue #911).
    rotation: rotation && {
      rotating: rotation.rotating,
      cadenceWeeks: rotation.cadenceWeeks,
      week: rotation.week,
      pushedCount: rotation.count,
      automatic: rotation.automatic,
      pins: rotationConfig.pins,
      skips: rotationConfig.skips.filter((skip) => skip.week === rotation.week),
    },
    // Fatigued: two or more lifts are, or several stalled together (issue #913).
    fatigue: stalls.fatigue,
    // Deload weeks (issue #915): the same load, about 40% fewer sets, every few
    // trained weeks or sooner on fatigue.
    deload: deload && {
      active: deload.current !== null,
      week: deload.current?.week ?? null,
      reason: deload.current?.reason ?? null,
      next: deload.next,
      everyWeeks: deload.everyWeeks,
      weeksSince: deload.weeksSince,
      setsKept: DELOAD_SETS_KEPT,
      past: deload.weeks
        .filter((week) => week !== deload.current)
        .map((week) => ({ week: week.week, reason: week.reason })),
    },
    lifts: lifts.map((lift) => {
      const exercise = exerciseById.get(lift.exerciseId);
      const rotationEntry = rotationOf.get(lift.exerciseId);
      const stored = {
        baselineE1rm: numberOrNull(lift.baselineE1rm),
        goalE1rm: numberOrNull(lift.goalE1rm),
      };
      const goal = block
        ? blockLiftGoal({
            block,
            stored,
            snapshot,
            exerciseId: lift.exerciseId,
            forecastAt,
            now,
          })
        : { ...stored, forecast: false };
      // A variant rung (issue #914) has the variant done in the lift's place.
      const activeRung = activePlateauStep(plateauConfig, lift.exerciseId, today);
      const doneId =
        activeRung?.rung === "variant" && activeRung.variantId
          ? activeRung.variantId
          : lift.exerciseId;
      const doneExercise = exerciseById.get(doneId) ?? catalogById.get(doneId);
      const {
        decision,
        repRange,
        tempo,
        rpeCap,
        held,
        deloadWeek,
        profile,
        e1rm,
        e1rmBand,
        uncertain,
        calibration,
        increment,
        incrementSource,
        gymId,
      } = callForLift({
        snapshot,
        exerciseId: doneId,
        equipment: doneExercise?.equipment,
        settings,
        block,
        injuryEffect: injuryPrpEffect({
          exerciseId: doneId,
          exercise: doneExercise
            ? {
                primaryMuscles: doneExercise.primaryMuscles ?? [],
                secondaryMuscles: doneExercise.secondaryMuscles ?? [],
              }
            : undefined,
          injuries: injuryRows,
          history: snapshot.history,
          today,
          dayKeyOf,
        }),
        injuryLimit: injuryLimit({
          exerciseId: doneId,
          injuries: injuryRows,
          today,
          units: user.units,
        }),
        held: rotationHolds(rotationEntry),
        deloadWeek: deload?.current != null,
        returning: rotationEntry?.reason === "returning",
        plateau: plateauCallFor({
          config: plateauConfig,
          exerciseId: doneId,
          history: snapshot.history,
          dayKeyOf,
          today,
        }),
        now,
      });
      const tier = liftTierInfo(exercise, tierOverrides[lift.exerciseId]);
      const ladder = exercise
        ? plateauSuggestion({
            config: plateauConfig,
            lift: exercise,
            tier: tier.tier,
            signal: stalls.lifts.get(lift.exerciseId),
            repRange,
            tempo: tempo ?? null,
            level: block?.experience,
            catalog,
            preferences: preferenceMap,
            injuries: injuryRows,
            trained,
            exclude: new Set(liftIds),
            today,
          })
        : { suggestion: null, hold: null };
      const rungVariant = (id: string | null) => {
        if (!id) return null;
        const found = exerciseById.get(id) ?? catalogById.get(id);
        return { id, name: found?.name ?? null };
      };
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
        tier,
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
          // True when this week's rotation holds the lift: STAY at the same weight (issue #911).
          held,
          // A deload week (issue #915): the same weight, about 40% fewer working sets.
          deloadWeek,
          reason: decision.reason,
          // The gap between the weights this lift can be loaded in, its machine's
          // lightest one, and where they came from, at the gym it was last done
          // at (issue #852). set_weight_step corrects them.
          weightStep: {
            step: stepSize(increment),
            start: typeof increment === "number" ? null : increment.start,
            source: incrementSource ?? "default",
            gymId: gymId ?? null,
          },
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
          // The calibration set PRP asks for today when it is unsure (issue #912): the top
          // set at this weight for repsLow–repsHigh, stopping at rpe (10 = a rep-out).
          calibration,
        },
        e1rm: {
          baseline: round(goal.baselineE1rm),
          current: round(progress.currentE1rm),
          goal: round(goal.goalE1rm),
          // A rolling phase's goal is a forecast from the estimate, not a fixed target (issue #917).
          goalIsForecast: goal.forecast,
        },
        status: progress.status,
        // Stalled (flat or falling e1RM against the expected rate, RPE steady) or
        // fatigued (RPE up at a fixed load, or stalled with several lifts), and why (issue #913).
        stall: (() => {
          const signal = stalls.lifts.get(lift.exerciseId);
          return (
            signal && {
              stalled: signal.stalled,
              fatigued: signal.fatigued,
              reason: signal.reason,
              exposures: signal.exposures,
              since: signal.since?.toISOString() ?? null,
              weeklyRate: signal.weeklyRate,
              repsLost: signal.repsLost,
            }
          );
        })(),
        // The plateau ladder (issue #914): the rung running now (a variant's call is
        // nextCall), whether the lift is just back from one (its first sessions back
        // calibrate), and the next rung PRP suggests for a stall, or why there is none.
        plateau: {
          active: activeRung && {
            rung: activeRung.rung,
            startedOn: activeRung.startedOn,
            endsOn: plateauStepEnd(activeRung),
            weeks: activeRung.weeks,
            range: activeRung.range,
            variant: rungVariant(activeRung.variantId),
            tempo: activeRung.tempo,
            extraSets: activeRung.extraSets,
          },
          returning:
            !activeRung &&
            plateauCallFor({
              config: plateauConfig,
              exerciseId: lift.exerciseId,
              history: snapshot.history,
              dayKeyOf,
              today,
            })?.returning === true,
          suggestion: ladder.suggestion && {
            rung: ladder.suggestion.rung,
            weeks: ladder.suggestion.weeks,
            range: ladder.suggestion.range,
            variant: ladder.suggestion.variant,
            tempo: ladder.suggestion.tempo,
            extraSets: ladder.suggestion.extraSets,
          },
          hold: ladder.hold,
        },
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

/** Every row the DPR picture is made from, read under RLS inside one transaction. */
export async function loadDprStatusInput(tx: DbOrTx, userId: string): Promise<DprStatusInput> {
  const [user] = await tx.select().from(users).where(eq(users.id, userId));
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

  // Strength lifts for the plateau ladder's variant rung (issue #914).
  const catalogRows = await tx
    .select({
      id: exercises.id,
      name: exercises.name,
      slug: exercises.slug,
      ownerId: exercises.ownerId,
      equipment: exercises.equipment,
      mechanic: exercises.mechanic,
      category: exercises.category,
      trackingType: exercises.trackingType,
      primaryMuscles: exercises.primaryMuscles,
      secondaryMuscles: exercises.secondaryMuscles,
      isArchived: exercises.isArchived,
    })
    .from(exercises)
    .where(
      and(
        eq(exercises.category, "strength"),
        eq(exercises.trackingType, "weight_reps"),
        eq(exercises.isArchived, false),
      ),
    );

  return {
    user,
    catalog: catalogRows,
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
  };
}

/** Read-only: loads the user's DPR config and history under RLS, writes nothing. */
export async function dprStatus(context: UserContext) {
  return withUser(context, async (tx) =>
    dprStatusFromRows(await loadDprStatusInput(tx, context.userId)),
  );
}
