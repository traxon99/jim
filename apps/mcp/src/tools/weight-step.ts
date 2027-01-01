import {
  buildDprSnapshot,
  hasMachineSteps,
  isMachineStep,
  liftLoadStep,
  lowestOnStep,
  parseMachineSteps,
  stepSize,
  weightsAtGym,
  withMachineStep,
} from "@jim/core";
import { users } from "@jim/db";
import { eq } from "drizzle-orm";
import type { UserContext } from "../context.js";
import { withUserWrite } from "../context.js";
import { loadDprStatusInput } from "./dpr-status.js";
import { findGym } from "./gyms.js";
import { resolveExercise } from "./resolve-exercise.js";

export interface SetWeightStepInput {
  /** An exercise id or name. */
  exercise: string;
  /** A gym id or name; "" for workouts with no gym. Omit for the gym the lift was last done at. */
  gym?: string;
  /** The gap between pins, in the user's units. "auto" clears the correction. */
  step: number | "auto";
  /** The machine's lightest weight; omit to work it out from the heaviest weight logged. */
  lightest?: number;
  dryRun?: boolean;
}

/** Corrects a machine's learned weight step (issue #852), like the exercise card's Weights sheet. */
export async function setWeightStep(context: UserContext, input: SetWeightStepInput) {
  return withUserWrite(context, input.dryRun ?? false, async (tx) => {
    const exercise = await resolveExercise(tx, context.userId, input.exercise);
    if (!hasMachineSteps(exercise.equipment)) {
      throw new Error(`${exercise.name} isn't a cable or machine lift, so it has no stack to set.`);
    }
    const picked =
      input.gym === undefined
        ? undefined
        : input.gym.trim() === ""
          ? null
          : (await findGym(tx, input.gym)).id;
    const { user, rows } = await loadDprStatusInput(tx, context.userId);
    const { history } = buildDprSnapshot(rows, {
      low: user.dprDefaultRepLow,
      high: user.dprDefaultRepHigh,
    });
    const read = (machineSteps: unknown) => {
      const found = liftLoadStep({
        history,
        exerciseId: exercise.id,
        equipment: exercise.equipment,
        units: user.units,
        increments: user.dprEquipmentIncrements,
        plates: user.availablePlates,
        machineSteps: parseMachineSteps(machineSteps),
        gymId: picked,
      });
      return {
        gymId: found.gymId,
        source: found.source,
        step: stepSize(found.loadStep),
        lightest: typeof found.loadStep === "number" ? null : found.loadStep.start,
      };
    };
    const previous = read(user.machineSteps);
    const logged = weightsAtGym(history, exercise.id, previous.gymId);
    let correction = null;
    if (input.step !== "auto") {
      const heaviest = Math.max(0, ...logged);
      correction = {
        step: input.step,
        start: input.lightest ?? (heaviest > 0 ? lowestOnStep(heaviest, input.step) : input.step),
        units: user.units,
      };
      if (!isMachineStep(correction)) throw new Error("The step must be above 0 and at most 200.");
    }
    const next = withMachineStep(user.machineSteps, exercise.id, previous.gymId, correction);
    await tx
      .update(users)
      .set({ machineSteps: next as typeof users.$inferInsert.machineSteps })
      .where(eq(users.id, context.userId));
    return {
      exercise: { id: exercise.id, name: exercise.name },
      units: user.units,
      previous,
      weightStep: read(next),
    };
  });
}
