import {
  type DprPlateauChange,
  PLATEAU_TUNING,
  type PlateauRung,
  type PlateauSuggestion,
  activePlateauStep,
  applyPlateauChange,
  buildExercisePreferenceMap,
  closeVariant,
  currentBlockOf,
  dayKey,
  isValidTimeZone,
  parsePlateauConfig,
  plateauConfigJson,
  plateauRungFor,
} from "@jim/core";
import { dprBlockLifts, dprBlocks, users } from "@jim/db";
import { and, eq, isNull } from "drizzle-orm";
import type { UserContext } from "../context.js";
import { withUserWrite } from "../context.js";
import { dprStatusFromRows, loadDprStatusInput } from "./dpr-status.js";
import { resolveExercise } from "./resolve-exercise.js";

export interface ApplyPrpPlateauStepInput {
  /** The stalled focused lift, by id or name. */
  exercise: string;
  /**
   * accept: start a rung (PRP's suggestion, or `rung`); not_now: put the
   * suggested rung off for two weeks, so the next suggestion is the rung
   * after it; end: stop the lift's running rung today.
   */
  action: "accept" | "not_now" | "end";
  /** Accept this rung instead of PRP's suggestion. */
  rung?: PlateauRung;
  /** With rung "variant": the exercise to do instead of PRP's pick, by id or name. */
  variant?: string;
  /** How long the rung runs, 3–6 weeks (default 4). */
  weeks?: number;
  dryRun?: boolean;
}

/**
 * The plateau ladder's Accept / Not now / End (issue #914), the same writes
 * as the PRP page's plateau row. Returns the lift's plateau state as it comes
 * out: the running rung, the return, and the next suggestion.
 */
export async function applyPrpPlateauStep(context: UserContext, input: ApplyPrpPlateauStepInput) {
  const weeks = input.weeks ?? PLATEAU_TUNING.weeks;
  if (
    !Number.isInteger(weeks) ||
    weeks < PLATEAU_TUNING.minWeeks ||
    weeks > PLATEAU_TUNING.maxWeeks
  ) {
    throw new Error(
      `weeks is a whole number from ${PLATEAU_TUNING.minWeeks} to ${PLATEAU_TUNING.maxWeeks}.`,
    );
  }
  if (input.variant !== undefined && input.rung !== "variant") {
    throw new Error('Pass variant only with rung: "variant".');
  }

  return withUserWrite(context, input.dryRun ?? false, async (tx) => {
    const statusInput = await loadDprStatusInput(tx, context.userId);
    const block = currentBlockOf(await tx.select().from(dprBlocks));
    if (!block) {
      throw new Error("No PRP block is running. Start one in the app on the PRP page first.");
    }
    const focused = new Set(
      (
        await tx
          .select()
          .from(dprBlockLifts)
          .where(and(eq(dprBlockLifts.blockId, block.id), isNull(dprBlockLifts.deletedAt)))
      ).map((lift) => lift.exerciseId),
    );
    const exercise = await resolveExercise(tx, context.userId, input.exercise);
    if (!focused.has(exercise.id)) {
      throw new Error(`${exercise.name} isn't a focused lift in this block.`);
    }
    const zone =
      statusInput.timeZone && isValidTimeZone(statusInput.timeZone) ? statusInput.timeZone : "UTC";
    const today = dayKey(statusInput.now, zone);
    const status = dprStatusFromRows(statusInput);
    const lift = status.lifts.find((entry) => entry.exercise.id === exercise.id);
    if (!lift) throw new Error(`${exercise.name} isn't a focused lift in this block.`);
    const previous = parsePlateauConfig(statusInput.user.dprPlateau);

    let change: DprPlateauChange;
    if (input.action === "end") {
      if (!activePlateauStep(previous, exercise.id, today)) {
        throw new Error(`${exercise.name} has no plateau rung running.`);
      }
      change = { end: exercise.id };
    } else if (input.action === "not_now") {
      const rung = input.rung ?? lift.plateau.suggestion?.rung;
      if (!rung) {
        throw new Error(
          `PRP has no plateau rung to put off for ${exercise.name} (${lift.plateau.hold}).`,
        );
      }
      change = { snooze: exercise.id, rung };
    } else {
      let suggestion: PlateauSuggestion | null = null;
      if (input.rung) {
        const variantRow = input.variant
          ? await resolveExercise(tx, context.userId, input.variant)
          : null;
        if (variantRow && variantRow.trackingType !== "weight_reps") {
          throw new Error(`${variantRow.name} isn't tracked by weight and reps.`);
        }
        const liftRow = statusInput.exercises.find((row) => row.id === exercise.id) ?? {
          id: exercise.id,
          name: exercise.name,
          mechanic: exercise.mechanic,
        };
        const made = plateauRungFor(input.rung, {
          lift: liftRow,
          tier: lift.tier.tier,
          repRange: lift.nextCall.repRange,
          tempo: lift.nextCall.tempo ?? null,
          variant: () =>
            variantRow ??
            closeVariant({
              lift: liftRow,
              catalog: statusInput.catalog ?? [],
              preferences: buildExercisePreferenceMap(statusInput.preferences ?? []),
              injuries:
                statusInput.user.injuriesAffectPrp === false ? [] : (statusInput.injuries ?? []),
              trained: new Set(statusInput.rows.sessionExercises.map((row) => row.exerciseId)),
              exclude: focused,
              today,
            }),
        });
        if (!made) {
          throw new Error(`The ${input.rung} rung doesn't fit ${exercise.name}.`);
        }
        if (made.variant?.id === exercise.id) {
          throw new Error("A variant has to be a different exercise.");
        }
        suggestion = { ...made, exerciseId: exercise.id, weeks };
      } else if (lift.plateau.suggestion) {
        suggestion = { ...lift.plateau.suggestion, exerciseId: exercise.id, weeks };
      }
      if (!suggestion) {
        throw new Error(
          `PRP doesn't suggest a plateau rung for ${exercise.name} right now (${lift.plateau.hold}). Pass rung to start one anyway.`,
        );
      }
      change = { accept: suggestion };
    }

    const next = applyPlateauChange(previous, change, today);
    const changed = JSON.stringify(previous) !== JSON.stringify(next);
    if (changed) {
      await tx
        .update(users)
        .set({ dprPlateau: plateauConfigJson(next) })
        .where(eq(users.id, context.userId));
    }
    const after = dprStatusFromRows({
      ...statusInput,
      user: { ...statusInput.user, dprPlateau: next },
    });
    const updated = after.lifts.find((entry) => entry.exercise.id === exercise.id);
    return {
      exercise: { id: exercise.id, name: exercise.name },
      action: input.action,
      changed,
      today,
      plateau: updated?.plateau ?? null,
      nextCall: updated && {
        call: updated.nextCall.call,
        weight: updated.nextCall.weight,
        targetReps: updated.nextCall.targetReps,
        repRange: updated.nextCall.repRange,
        tempo: updated.nextCall.tempo,
      },
    };
  });
}
