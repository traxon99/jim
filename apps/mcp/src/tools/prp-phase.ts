import {
  DPR_BLOCK_WEEKS,
  DPR_DELOAD_WEEK_DAYS,
  DPR_PRESETS,
  type DprBlockWeeks,
  type DprPresetName,
  type ExperienceLevel,
  ROLLING_PHASE_END,
  baselineE1rm,
  blockEffectiveEnd,
  blockHasEnded,
  blockRecapSummary,
  buildDprSnapshot,
  computeGoal,
  currentBlockOf,
  e1rmSeries,
  hasRecordedWeight,
  inferExperience,
  isDprFocusable,
  isRollingPhase,
  liftRecap,
  nextBlockBaselines,
  programExerciseIds,
  uuidv7,
} from "@jim/core";
import {
  type DbOrTx,
  dprBlockLifts,
  dprBlocks,
  exercises,
  programRoutines,
  programs,
  routineExercises,
  users,
} from "@jim/db";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import type { UserContext } from "../context.js";
import { withUserWrite } from "../context.js";
import { MCP_DEVICE_ID } from "./create-routine.js";
import { dprStatusFromRows, loadDprStatusInput } from "./dpr-status.js";
import { resolveExercise } from "./resolve-exercise.js";

/*
 * PRP phases over MCP (issue #917, the deferred block part of #437): start,
 * end and renew a phase, and switch mesocycle mode, as the PRP page does. A
 * phase is a rolling block: no planned end, a deload week every 4–6 trained
 * weeks or on fatigue, and goals forecast from the e1RM estimate. A fixed
 * 6, 8 or 12-week block (Advanced in the app) is still offered by `weeks`.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

type BlockRow = typeof dprBlocks.$inferSelect;
type BlockLiftRow = typeof dprBlockLifts.$inferSelect;

function numeric(value: number | null): string | null {
  return value === null ? null : value.toFixed(2);
}

const stamp = () => ({
  updatedAt: new Date(),
  deviceId: MCP_DEVICE_ID,
  serverSeq: sql`nextval('sync_seq')`,
});

async function liveLifts(tx: DbOrTx, blockId: string): Promise<BlockLiftRow[]> {
  return (
    await tx
      .select()
      .from(dprBlockLifts)
      .where(and(eq(dprBlockLifts.blockId, blockId), isNull(dprBlockLifts.deletedAt)))
  ).sort((a, b) => a.position - b.position);
}

async function namesOf(tx: DbOrTx, ids: readonly string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const rows = await tx
    .select({ id: exercises.id, name: exercises.name })
    .from(exercises)
    .where(inArray(exercises.id, [...ids]));
  return new Map(rows.map((row) => [row.id, row.name]));
}

/** The running block's picture as `dpr_status` shows it, read after the writes. */
async function phaseStatus(tx: DbOrTx, userId: string) {
  const status = dprStatusFromRows(await loadDprStatusInput(tx, userId));
  return {
    enabled: status.enabled,
    block: status.block,
    lifts: status.lifts.map((lift) => ({
      exercise: lift.exercise,
      e1rm: lift.e1rm,
      status: lift.status,
    })),
  };
}

interface NewPhase {
  userId: string;
  liftIds: readonly string[];
  /** Null for a rolling phase. */
  weeks: DprBlockWeeks | null;
  preset: DprPresetName;
  experience: ExperienceLevel;
  volumeMode: boolean;
  programId: string | null;
  /** Renewing: the ended phase's final e1RMs. */
  baselines?: ReadonlyMap<string, number>;
  history: Parameters<typeof e1rmSeries>[0];
  now: Date;
}

/** The app's `startDprBlock`: the block row and its lifts, baselines as of now. */
async function insertPhase(tx: DbOrTx, phase: NewPhase): Promise<string> {
  const { now, weeks } = phase;
  const blockId = uuidv7();
  await tx.insert(dprBlocks).values({
    id: blockId,
    userId: phase.userId,
    startedAt: now,
    weeks: weeks ?? 0,
    endsAt: weeks === null ? ROLLING_PHASE_END : new Date(now.getTime() + weeks * 7 * DAY_MS),
    status: "active",
    aggressiveness: phase.preset,
    experience: phase.experience,
    volumeMode: phase.volumeMode,
    rolling: weeks === null,
    programId: phase.programId,
    createdAt: now,
    updatedAt: now,
    deviceId: MCP_DEVICE_ID,
  });
  for (const [position, exerciseId] of phase.liftIds.entries()) {
    const baseline =
      phase.baselines?.get(exerciseId) ?? baselineE1rm(e1rmSeries(phase.history, exerciseId), now);
    // A phase's goal is a forecast, worked out when it's shown.
    const goal =
      baseline === null || weeks === null
        ? null
        : computeGoal(baseline, phase.experience, DPR_PRESETS[phase.preset], weeks);
    await tx.insert(dprBlockLifts).values({
      id: uuidv7(),
      userId: phase.userId,
      blockId,
      exerciseId,
      position,
      baselineE1rm: numeric(baseline),
      goalE1rm: numeric(goal),
      updatedAt: now,
      deviceId: MCP_DEVICE_ID,
    });
  }
  return blockId;
}

/**
 * Ends a running block for good: a deload week first, or done. A block still
 * running ends today; one already past its end keeps its (layoff-shifted)
 * end, as the app's recap does. Returns each lift's recap.
 */
async function finishBlock(
  tx: DbOrTx,
  input: Awaited<ReturnType<typeof loadDprStatusInput>>,
  block: BlockRow,
  then: "deload" | "complete",
) {
  const snapshot = buildDprSnapshot(input.rows, {
    low: input.user.dprDefaultRepLow,
    high: input.user.dprDefaultRepHigh,
  });
  const now = input.now;
  const lifts = await liveLifts(tx, block.id);
  const ids = lifts.map((lift) => lift.exerciseId);
  if (block.status === "deload" && then === "deload") {
    throw new Error(
      "This block is already in its deload week. End it without deload_week to finish it.",
    );
  }
  const ended = block.status === "deload" || blockHasEnded(block, snapshot, ids, now);
  const end = ended ? blockEffectiveEnd(block, snapshot, ids, now) : now;
  const recaps = lifts.map((lift) =>
    liftRecap(
      snapshot,
      lift.exerciseId,
      block,
      {
        baselineE1rm: lift.baselineE1rm === null ? null : Number(lift.baselineE1rm),
        // A phase sets no goal to hit.
        goalE1rm: lift.goalE1rm === null || isRollingPhase(block) ? null : Number(lift.goalE1rm),
      },
      end,
    ),
  );

  if (then === "deload") {
    await tx
      .update(dprBlocks)
      .set({
        status: "deload",
        endsAt: new Date(now.getTime() + DPR_DELOAD_WEEK_DAYS * DAY_MS),
        ...stamp(),
      })
      .where(eq(dprBlocks.id, block.id));
  } else {
    await tx
      .update(dprBlocks)
      .set({
        status: "completed",
        ...(ended ? {} : { endsAt: now }),
        ...stamp(),
      })
      .where(eq(dprBlocks.id, block.id));
  }

  const names = await namesOf(tx, ids);
  return {
    recaps,
    summary: blockRecapSummary(recaps),
    view: recaps.map((recap) => ({
      exercise: { id: recap.exerciseId, name: names.get(recap.exerciseId) ?? null },
      baselineE1rm: recap.baselineE1rm,
      finalE1rm: recap.finalE1rm,
      change: recap.change,
      goalE1rm: recap.goalE1rm,
      hitGoal: recap.hitGoal,
      bestSet: recap.bestSet && {
        date: recap.bestSet.date.toISOString(),
        weight: recap.bestSet.weight,
        reps: recap.bestSet.reps,
        rpe: recap.bestSet.rpe,
      },
    })),
  };
}

export interface StartPrpPhaseInput {
  /** Exercise ids or names, in order. */
  lifts?: readonly string[];
  /** Also every weighted lift in the active program with a recorded weight; the default with no lifts. */
  addProgramLifts?: boolean;
  experience?: ExperienceLevel;
  preset?: DprPresetName;
  /** A fixed block of 6, 8 or 12 weeks instead of a rolling phase. */
  weeks?: number;
  volumeMode?: boolean;
  dryRun?: boolean;
}

/**
 * The PRP page's setup: a rolling phase (or a fixed block) on the lifts
 * given, turning PRP on with the level and preset, as the app's Start does.
 */
export async function startPrpPhase(context: UserContext, input: StartPrpPhaseInput) {
  const weeks = input.weeks ?? null;
  if (weeks !== null && !(DPR_BLOCK_WEEKS as readonly number[]).includes(weeks)) {
    throw new Error("A fixed block runs 6, 8 or 12 weeks. Leave weeks out for a rolling phase.");
  }
  return withUserWrite(context, input.dryRun ?? false, async (tx) => {
    const status = await loadDprStatusInput(tx, context.userId);
    const { user, now } = status;
    if (currentBlockOf(status.blocks)) {
      throw new Error(
        "A PRP block is already running. End it with end_prp_phase, or renew it with renew_prp_phase.",
      );
    }
    const snapshot = buildDprSnapshot(status.rows, {
      low: user.dprDefaultRepLow,
      high: user.dprDefaultRepHigh,
    });

    const wanted: string[] = [];
    for (const query of input.lifts ?? []) {
      const exercise = await resolveExercise(tx, context.userId, query);
      if (!isDprFocusable(exercise)) {
        throw new Error(
          `${exercise.name} isn't a weighted lift, so PRP can't call a weight for it.`,
        );
      }
      if (!wanted.includes(exercise.id)) wanted.push(exercise.id);
    }
    const live = (await tx.select().from(programs)).filter((program) => !program.deletedAt);
    const active = live.find((program) => program.isActive) ?? null;
    if (input.addProgramLifts ?? (input.lifts ?? []).length === 0) {
      if (!active) throw new Error("No active program to take lifts from. Name the lifts.");
      const ids = programExerciseIds(
        active.id,
        await tx.select().from(programRoutines),
        await tx.select().from(routineExercises),
      );
      const rows = ids.length
        ? await tx.select().from(exercises).where(inArray(exercises.id, ids))
        : [];
      const byId = new Map(rows.map((row) => [row.id, row]));
      for (const id of ids) {
        const exercise = byId.get(id);
        if (!exercise || !isDprFocusable(exercise) || wanted.includes(id)) continue;
        if (!hasRecordedWeight(snapshot.history, id)) continue;
        wanted.push(id);
      }
    }
    if (wanted.length === 0) {
      throw new Error("PRP needs at least one weighted lift with a recorded weight.");
    }

    const historyWeeks = snapshot.firstSessionAt
      ? (now.getTime() - snapshot.firstSessionAt.getTime()) / (7 * DAY_MS)
      : 0;
    const experience =
      input.experience ??
      user.dprExperience ??
      inferExperience({ historyWeeks, e1rmByLift: {}, profile: null });
    const preset = input.preset ?? user.dprAggressiveness;
    await insertPhase(tx, {
      userId: context.userId,
      liftIds: wanted,
      weeks: weeks as DprBlockWeeks | null,
      preset,
      experience,
      volumeMode: input.volumeMode ?? false,
      programId: active?.id ?? null,
      history: snapshot.history,
      now,
    });
    await tx
      .update(users)
      .set({ dprEnabled: true, dprExperience: experience, dprAggressiveness: preset })
      .where(eq(users.id, context.userId));
    return phaseStatus(tx, context.userId);
  });
}

export interface EndPrpPhaseInput {
  /** A deload week first (same weights, fewer sets); otherwise done now. */
  deloadWeek?: boolean;
  dryRun?: boolean;
}

/** The PRP page's End phase and recap: a deload week, or straight to done. */
export async function endPrpPhase(context: UserContext, input: EndPrpPhaseInput) {
  return withUserWrite(context, input.dryRun ?? true, async (tx) => {
    const block = currentBlockOf(await tx.select().from(dprBlocks));
    if (!block) throw new Error("No PRP block is running.");
    const then = input.deloadWeek ? "deload" : "complete";
    const status = await loadDprStatusInput(tx, context.userId);
    const { summary, view } = await finishBlock(tx, status, block, then);
    const [after] = await tx.select().from(dprBlocks).where(eq(dprBlocks.id, block.id));
    return {
      deloadWeek: then === "deload",
      block: after && {
        id: after.id,
        rolling: isRollingPhase(after),
        status: after.status,
        startedAt: after.startedAt.toISOString(),
        endsAt: after.endsAt.toISOString(),
      },
      summary,
      lifts: view,
    };
  });
}

export interface RenewPrpPhaseInput {
  experience?: ExperienceLevel;
  preset?: DprPresetName;
  dryRun?: boolean;
}

/**
 * Ends the running block and starts a new rolling phase on the same lifts
 * at once, each from its final e1RM, as the recap's "Start next phase" with
 * the lifts carried over does.
 */
export async function renewPrpPhase(context: UserContext, input: RenewPrpPhaseInput) {
  return withUserWrite(context, input.dryRun ?? true, async (tx) => {
    const status = await loadDprStatusInput(tx, context.userId);
    const block = currentBlockOf(await tx.select().from(dprBlocks));
    if (!block) throw new Error("No PRP block is running. Start one with start_prp_phase.");
    const lifts = await liveLifts(tx, block.id);
    if (lifts.length === 0)
      throw new Error("The running block has no focused lifts to carry over.");
    const { recaps, summary, view } = await finishBlock(tx, status, block, "complete");
    const snapshot = buildDprSnapshot(status.rows, {
      low: status.user.dprDefaultRepLow,
      high: status.user.dprDefaultRepHigh,
    });
    const experience = input.experience ?? block.experience;
    const preset = input.preset ?? block.aggressiveness;
    const now = status.now;
    await insertPhase(tx, {
      userId: context.userId,
      liftIds: lifts.map((lift) => lift.exerciseId),
      weeks: null,
      preset,
      experience,
      volumeMode: block.volumeMode,
      programId: block.programId,
      baselines: nextBlockBaselines(recaps),
      history: snapshot.history,
      now,
    });
    if (input.experience || input.preset) {
      await tx
        .update(users)
        .set({ dprExperience: experience, dprAggressiveness: preset })
        .where(eq(users.id, context.userId));
    }
    return {
      ended: { summary, lifts: view },
      ...(await phaseStatus(tx, context.userId)),
    };
  });
}

export interface SetPrpVolumeModeInput {
  on: boolean;
  dryRun?: boolean;
}

/** Mesocycle mode (issue #250) on the running block, as the PRP page's switch. */
export async function setPrpVolumeMode(context: UserContext, input: SetPrpVolumeModeInput) {
  return withUserWrite(context, input.dryRun ?? false, async (tx) => {
    const block = currentBlockOf(await tx.select().from(dprBlocks));
    if (!block) throw new Error("No PRP block is running. Start one with start_prp_phase.");
    const changed = block.volumeMode !== input.on;
    if (changed) {
      await tx
        .update(dprBlocks)
        .set({ volumeMode: input.on, ...stamp() })
        .where(eq(dprBlocks.id, block.id));
    }
    return { volumeMode: input.on, changed };
  });
}
