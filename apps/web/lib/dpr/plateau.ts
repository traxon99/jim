import type { JimDatabase } from "@/lib/db/schema";
import { db } from "@/lib/db/schema";
import { patchSettings } from "@/lib/settings";
import {
  type DprPlateauChange,
  type DprPlateauStep,
  type PlateauSuggestion,
  activePlateauStep,
  applyPlateauChange,
  exerciseDisplayName,
  lastWorkingSetCount,
  parsePlateauConfig,
  plateauConfigJson,
  plateauStepEnd,
  plateauSuggestion,
} from "@jim/core";
import { type DprContext, dprCallFor } from "./calls";

/** A focused lift's place on the plateau ladder (issue #914), for the PRP page. */
export interface LiftPlateauState {
  /** The rung running now, and the variant's name for a variant rung. */
  active: (DprPlateauStep & { endsOn: string; variantName: string | null }) | null;
  /** The next rung PRP suggests for a stall. */
  suggestion: PlateauSuggestion | null;
}

/** Null when the lift has nothing to show: not stalled and no rung running. */
export function liftPlateauState(context: DprContext, exerciseId: string): LiftPlateauState | null {
  const exercise = context.exercises.get(exerciseId);
  if (!exercise) return null;
  const step = activePlateauStep(context.plateau, exerciseId, context.today);
  if (step) {
    const variant = step.variantId ? context.exercises.get(step.variantId) : null;
    return {
      active: {
        ...step,
        endsOn: plateauStepEnd(step),
        variantName: variant ? exerciseDisplayName(variant) : null,
      },
      suggestion: null,
    };
  }
  const call = dprCallFor(context, exerciseId);
  if (!call) return null;
  const { suggestion } = plateauSuggestion({
    config: context.plateau,
    lift: exercise,
    tier: context.snapshot.profiles?.tiers[exerciseId] ?? null,
    signal: context.stalls.get(exerciseId),
    repRange: call.repRange,
    tempo: call.tempo ?? null,
    level: context.block.experience,
    catalog: [...context.exercises.values()],
    preferences: context.preferences,
    injuries: context.injuries,
    trained: new Set(context.snapshot.usageRows.map((row) => row.exerciseId)),
    exclude: new Set(context.lifts.keys()),
    workingSets: lastWorkingSetCount(context.snapshot.history, exerciseId),
    today: context.today,
  });
  if (!suggestion) return null;
  const variant = suggestion.variant && context.exercises.get(suggestion.variant.id);
  return {
    active: null,
    suggestion:
      suggestion.variant && variant
        ? { ...suggestion, variant: { ...suggestion.variant, name: exerciseDisplayName(variant) } }
        : suggestion,
  };
}

/**
 * Accept, Not now or End (issue #914). Sends the whole config, as settings
 * patch whole values.
 */
export async function changePlateau(
  current: unknown,
  change: DprPlateauChange,
  today: string,
  database: JimDatabase = db,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const next = applyPlateauChange(parsePlateauConfig(current), change, today);
  return patchSettings({ dprPlateau: plateauConfigJson(next) }, database);
}

function shortDay(day: string): string {
  return new Date(`${day}T12:00:00`).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
}

/** The rung in a few words: "4–6 reps", "Paused Bench Press", "3-2-X tempo", "+1 set". */
export function plateauRungLabel(
  rung: Pick<PlateauSuggestion, "rung" | "range" | "tempo" | "extraSets"> & {
    variantName: string | null;
  },
): string {
  switch (rung.rung) {
    case "range":
      return rung.range ? `${rung.range.low}–${rung.range.high} reps` : "New rep range";
    case "variant":
      return rung.variantName ?? "Variant";
    case "tempo":
      return `${rung.tempo ?? ""} tempo`.trim();
    case "volume":
      return `+${rung.extraSets ?? 1} ${rung.extraSets === 2 ? "sets" : "set"}`;
  }
}

/** "4–6 reps · 4 wk" for a suggestion, "4–6 reps · to Jan 5" for a running rung. */
export function plateauLine(state: LiftPlateauState): string | null {
  if (state.active) {
    return `${plateauRungLabel(state.active)} · to ${shortDay(state.active.endsOn)}`;
  }
  const s = state.suggestion;
  if (!s) return null;
  return `${plateauRungLabel({ ...s, variantName: s.variant?.name ?? null })} · ${s.weeks} wk`;
}
