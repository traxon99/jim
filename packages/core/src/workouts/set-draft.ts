import { clampRpe } from "../sessions/rpe";
import { formatSetValue } from "./set-field-edit";
import { SET_KINDS, type SetKind } from "./set-kinds";

/** In-progress values for one planned set row before it's logged. */
export interface SessionSetDraftValues {
  weight: string;
  reps: string;
  rpe: string;
  kind: SetKind;
  /**
   * Marked (or unmarked) as a calibration set from the set menu (issue #912).
   * Absent: the row is one when it's the set PRP asks to calibrate.
   */
  calibration?: boolean;
}

export function parseSetDraftNumber(value: string): number | null {
  if (value.trim() === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export function parseSetDraftRpe(value: string): number | null {
  const n = parseSetDraftNumber(value);
  return n == null ? null : clampRpe(n);
}

/**
 * How long after a set is logged a tap on its ✓ is ignored (issue #645).
 * The ✓ stays where Log was (issue #318), so without this the second tap of
 * a quick double tap would unlog the set it just logged.
 */
export const UNLOG_GRACE_MS = 1000;

export function canUnlogSet(completedAt: Date, now: Date): boolean {
  return now.getTime() - new Date(completedAt).getTime() >= UNLOG_GRACE_MS;
}

/**
 * The planned row an unlogged set goes back to (issue #645): its logged
 * values typed in, ready to fix and log again. A set kind that's no longer
 * offered (an old "drop" set) comes back as a working set.
 */
export function unloggedSetDraft(set: {
  weight: string | number | null;
  reps: number | null;
  rpe: string | number | null;
  kind: string;
  calibration?: boolean | null;
}): SessionSetDraftValues {
  return {
    weight: formatSetValue(set.weight),
    reps: set.reps == null ? "" : String(set.reps),
    rpe: formatSetValue(set.rpe),
    kind: (SET_KINDS as readonly string[]).includes(set.kind) ? (set.kind as SetKind) : "working",
    calibration: set.calibration === true,
  };
}

/**
 * Last time's working sets on one line under the exercise name (#854), where
 * the table's Prev column used to be: "185 × 8, 8, 7" when the weight held,
 * else "185 × 8, 190 × 7". Null with nothing to show.
 */
export function lastTimeLine(sets: readonly { weight: number | null; reps: number | null }[]) {
  const shown = sets.filter((set) => set.weight != null || set.reps != null);
  if (shown.length === 0) return null;
  const weights = new Set(shown.map((set) => set.weight));
  const reps = (set: { reps: number | null }) => (set.reps == null ? "—" : String(set.reps));
  const weight = (set: { weight: number | null }) =>
    set.weight == null ? "—" : formatSetValue(set.weight);
  const first = shown[0];
  if (first && weights.size === 1) {
    return `${weight(first)} × ${shown.map(reps).join(", ")}`;
  }
  return shown.map((set) => `${weight(set)} × ${reps(set)}`).join(", ");
}
