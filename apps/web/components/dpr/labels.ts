import { DPR_PRESETS, type DprPresetName, type ExperienceLevel, GOAL_TABLE } from "@jim/core";

export const PRESET_LABELS: Record<DprPresetName, string> = {
  conservative: "Conservative",
  moderate: "Moderate",
  aggressive: "Aggressive",
};

export const EXPERIENCE_LABELS: Record<ExperienceLevel, string> = {
  novice: "Novice",
  intermediate: "Intermediate",
  advanced: "Advanced",
};

function pct(n: number): string {
  return `${Math.round(n * 1000) / 10}%`;
}

/**
 * e.g. "~5% jumps · RPE caps 1 higher · goal +12% e1RM in 12 wks". A preset
 * scales each lift's progression profile (issue #908): the % jump applies to
 * double progression only, and the cap shifts from the profile's own.
 */
export function presetSummary(
  name: DprPresetName,
  level: ExperienceLevel,
  /** A rolling phase (issue #917) forecasts its goals, so none is quoted. */
  rolling = false,
): string {
  const preset = DPR_PRESETS[name];
  const jump = preset.jumpPct === null ? "One-step jumps" : `~${pct(preset.jumpPct)} jumps`;
  const when =
    preset.qualifyingSessions > 1 ? ` after ${preset.qualifyingSessions} sessions in a row` : "";
  const shift = preset.rpeCap - DPR_PRESETS.moderate.rpeCap;
  const cap = shift === 0 ? "" : ` · RPE caps ${Math.abs(shift)} ${shift > 0 ? "higher" : "lower"}`;
  if (rolling) return `${jump}${when}${cap}`;
  const goal = pct(GOAL_TABLE[level][preset.goalPoint]);
  return `${jump}${when}${cap} · goal +${goal} e1RM in 12 wks`;
}

export function formatWeight(value: number | null, units: string): string {
  if (value === null) return "—";
  return `${Math.round(value)} ${units}`;
}

export function formatDate(date: Date): string {
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}
