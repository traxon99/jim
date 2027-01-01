"use client";

import {
  type MachineSet,
  type MachineSettings,
  StackRow,
  formatWeight,
  machineHistory,
  machineStepFor,
  stackFor,
} from "@/components/exercises/machine-stack";
import { MachineWeightsSheet } from "@/components/exercises/machine-weights-sheet";
import { ChevronRight } from "@/components/icons/solar";
import type { ExerciseRow } from "@/lib/db/schema";
import { useGyms } from "@/lib/gyms/use-gyms";
import { hasMachineSteps, stepSize } from "@jim/core";
import { useId, useMemo, useState } from "react";

/**
 * A cable or machine lift's stack on its card (issue #852): the weights PRP
 * can ask for where it was last done. The step opens a sheet to correct it.
 */
export function MachineWeights({
  exercise,
  settings,
  sets,
}: {
  exercise: ExerciseRow;
  settings: MachineSettings;
  sets: readonly MachineSet[];
}) {
  const headingId = useId();
  const [editing, setEditing] = useState(false);
  const history = useMemo(() => machineHistory(exercise.id, sets), [exercise.id, sets]);
  const gyms = useGyms();
  const found = useMemo(() => {
    const latest = machineStepFor(exercise, settings, history);
    // A deleted gym can't be picked again, so new workouts there have none.
    const gone = gyms && latest.gymId && !gyms.some((gym) => gym.id === latest.gymId);
    return gone ? machineStepFor(exercise, settings, history, null) : latest;
  }, [exercise, settings, history, gyms]);
  const stack = useMemo(
    () => stackFor(found.loadStep, history, exercise.id, found.gymId),
    [found, history, exercise.id],
  );
  if (!hasMachineSteps(exercise.equipment) || stack.length === 0) return null;

  return (
    <section aria-labelledby={headingId}>
      <div className="flex items-center justify-between gap-2">
        <h2 id={headingId} className="text-sm font-semibold">
          Weights
        </h2>
        <button
          type="button"
          onClick={() => setEditing(true)}
          className="press -mr-1 flex min-h-11 items-center gap-0.5 rounded-control pl-3 text-sm font-medium text-zinc-500 tabular-nums dark:text-zinc-400"
        >
          {formatWeight(stepSize(found.loadStep))} {settings.units} steps
          <ChevronRight className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
        </button>
      </div>
      <StackRow weights={stack} units={settings.units} />
      {editing && (
        <MachineWeightsSheet
          exercise={exercise}
          settings={settings}
          history={history}
          initialGymId={found.gymId}
          onClose={() => setEditing(false)}
        />
      )}
    </section>
  );
}
