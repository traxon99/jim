import type { DprPresetName, ExperienceLevel } from "@jim/core";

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

export function formatWeight(value: number | null, units: string): string {
  if (value === null) return "—";
  return `${Math.round(value)} ${units}`;
}

export function formatDate(date: Date): string {
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}
