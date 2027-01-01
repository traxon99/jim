"use client";

import type { ExerciseRow, SetRow, SettingsRow } from "@/lib/db/schema";
import {
  type IncrementOverrides,
  type LoadStep,
  type StackWeight,
  liftLoadStep,
  parseMachineSteps,
  stackWeights,
  weightsAtGym,
} from "@jim/core";
import { useEffect, useRef } from "react";

export interface MachineSet {
  kind: SetRow["kind"];
  weight: string | number | null;
  completedAt: Date;
  gymId: string | null;
  sessionEnded: boolean;
}

export type MachineSettings = Pick<
  SettingsRow,
  "units" | "dprEquipmentIncrements" | "availablePlates" | "machineSteps"
>;

export function formatWeight(n: number): string {
  return String(Math.round(n * 100) / 100);
}

/** A lift's sets in the shape the step learning reads, finished workouts only, as PRP does. */
export function machineHistory(exerciseId: string, sets: readonly MachineSet[]) {
  return sets
    .filter((set) => set.sessionEnded)
    .map((set) => ({
      exerciseId,
      date: set.completedAt,
      gymId: set.gymId,
      sets: [
        {
          kind: set.kind,
          weight: set.weight == null ? null : Number(set.weight),
          reps: null,
          rpe: null,
        },
      ],
    }));
}

/** The step a lift uses at a gym (left out, where it was last done), with or without corrections. */
export function machineStepFor(
  exercise: Pick<ExerciseRow, "id" | "equipment">,
  settings: MachineSettings,
  history: ReturnType<typeof machineHistory>,
  gymId?: string | null,
  corrected = true,
) {
  return liftLoadStep({
    history,
    exerciseId: exercise.id,
    equipment: exercise.equipment,
    units: settings.units,
    increments: settings.dprEquipmentIncrements as IncrementOverrides,
    plates: settings.availablePlates,
    machineSteps: corrected ? parseMachineSteps(settings.machineSteps) : null,
    gymId,
  });
}

/** The machine's weights in a row: used ones filled, the next one up outlined, the rest dashed. */
export function StackRow({ weights, units }: { weights: readonly StackWeight[]; units: string }) {
  const ref = useRef<HTMLUListElement>(null);
  const next = weights.findIndex((_, i) => weights.slice(i).every((w) => !w.used));
  // Opens on the heaviest weights: the stack below them can run long.
  const shown = weights.map((w) => w.weight).join();
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-runs when the weights change
  useEffect(() => {
    const row = ref.current;
    const chip = row?.children[next];
    if (!row || !(chip instanceof HTMLElement)) return;
    row.scrollLeft = chip.offsetLeft + chip.offsetWidth - row.clientWidth + 28;
  }, [shown, next]);

  return (
    <ul
      ref={ref}
      aria-label="Weights on this machine"
      className="no-scrollbar relative -mx-4 flex gap-2 overflow-x-auto overscroll-x-contain px-4 py-0.5"
    >
      {weights.map(({ weight, used }, i) => (
        <li
          key={weight}
          aria-label={`${formatWeight(weight)} ${units}${used ? ", lifted" : i === next ? ", next" : ""}`}
          className={`flex h-11 min-w-14 shrink-0 items-center justify-center rounded-control px-3 text-[15px] font-semibold tabular-nums ${
            used
              ? "bg-zinc-500/12 dark:bg-zinc-500/24"
              : i === next
                ? "border-2 border-accent"
                : "border border-dashed border-zinc-400 text-zinc-500 dark:border-zinc-600 dark:text-zinc-400"
          }`}
        >
          {formatWeight(weight)}
        </li>
      ))}
    </ul>
  );
}

export function stackFor(
  loadStep: LoadStep,
  history: ReturnType<typeof machineHistory>,
  exerciseId: string,
  gymId: string | null,
): StackWeight[] {
  return stackWeights(loadStep, weightsAtGym(history, exerciseId, gymId));
}
