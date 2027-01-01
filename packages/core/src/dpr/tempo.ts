import { epleyWeightForReps } from "../epley";
import { formatTempo, parseTempo, tempoSecondsPerRep } from "../routines/tempo";
import type { DprHistoryEntry, RepRange } from "./decide";
import { sessionE1rm } from "./e1rm";
import {
  type EquipmentBucket,
  type LoadStep,
  normalizeEquipment,
  roundToIncrement,
} from "./equipment-increments";
import { countsForDpr, dprSetRpe } from "./set-kinds";
import type { RoutineTempoSource } from "./snapshot";
import { type LiftTier, type TierExercise, type TierOverrides, resolveLiftTier } from "./tier";

/**
 * Tempo in PRP (PRP v2, issue #916). PRP history is keyed on (exercise, rep
 * range, tempo): a 3-1-1 set of 10 and a bounced set of 10 are not the same
 * work. A lift with no tempo (null) keys as "no tempo", so a lift that never
 * had one keeps all its history.
 */

/** The key a tempo has in PRP history: its canonical form, null for none or an unreadable one. */
export function tempoKey(text: string | null | undefined): string | null {
  const tempo = parseTempo(text);
  return tempo ? formatTempo(tempo) : null;
}

/** What a rep with no tempo counts as when comparing it with a slower one. */
const UNSET_SECONDS_PER_REP = 2;
/** e1RM given up per extra second a rep takes: slower reps move less load. */
const PENALTY_PER_SECOND = 0.02;
const MAX_TEMPO_PENALTY = 0.1;

function secondsPerRep(key: string | null): number {
  const tempo = parseTempo(key);
  return tempo ? tempoSecondsPerRep(tempo) : UNSET_SECONDS_PER_REP;
}

/**
 * The share of e1RM a slower tempo is expected to cost against `from`: 2%
 * per extra second per rep, up to 10%. A faster tempo costs nothing; PRP
 * doesn't credit it either.
 */
export function tempoPenalty(from: string | null, to: string | null): number {
  const extra = secondsPerRep(tempoKey(to)) - secondsPerRep(tempoKey(from));
  return Math.min(MAX_TEMPO_PENALTY, Math.max(0, extra * PENALTY_PER_SECOND));
}

/** Whether a history entry was lifted at this tempo (null matches a lift with none). */
export function entryHasTempo(
  entry: Pick<DprHistoryEntry, "tempo">,
  tempo: string | null,
): boolean {
  return tempoKey(entry.tempo) === tempoKey(tempo);
}

/**
 * The tempo a lift runs at now when no routine says: the one it was last
 * lifted at, so a lift with no tempo history reads as no tempo.
 */
export function latestTempo(
  history: readonly DprHistoryEntry[],
  exerciseId: string,
): string | null {
  let latest: DprHistoryEntry | null = null;
  for (const entry of history) {
    if (entry.exerciseId !== exerciseId) continue;
    if (!latest || entry.date > latest.date) latest = entry;
  }
  return latest ? tempoKey(latest.tempo) : null;
}

/**
 * The tempo a lift runs at now with no routine in play (issue #916): its most
 * recently updated routine lift's, else the one it was last done at; a lift
 * with no tempo anywhere is null, the key all its older history has.
 */
export function currentTempo(
  snapshot: { history: readonly DprHistoryEntry[]; routineTempos?: readonly RoutineTempoSource[] },
  exerciseId: string,
): string | null {
  const routine = (snapshot.routineTempos ?? [])
    .filter((source) => source.exerciseId === exerciseId)
    .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())[0];
  return routine ? routine.tempo : latestTempo(snapshot.history, exerciseId);
}

/**
 * A starting weight for a lift at a tempo it has no history at: the e1RM of
 * its latest session at the same rep range and another tempo, less the
 * slower-tempo penalty, as the weight for the bottom of the range. Null when
 * there is nothing to seed from, or that session had no RPE-eligible sets.
 */
export function tempoSeedWeight(input: {
  history: readonly DprHistoryEntry[];
  exerciseId: string;
  repRange: RepRange;
  tempo: string | null;
  /** Reps to failure the seed weight should allow: the target reps plus the RPE reserve. */
  repsToFailure: number;
  increment: LoadStep;
}): number | null {
  const { history, exerciseId, repRange, tempo, repsToFailure, increment } = input;
  const other = history
    .filter(
      (entry) =>
        entry.exerciseId === exerciseId &&
        entry.repRange.low === repRange.low &&
        entry.repRange.high === repRange.high &&
        !entryHasTempo(entry, tempo),
    )
    .sort((a, b) => b.date.getTime() - a.date.getTime())
    .find((entry) => {
      const working = entry.sets.filter((set) => countsForDpr(set.kind) && set.weight && set.reps);
      return working.length > 0 && working.every((set) => dprSetRpe(set) !== null);
    });
  if (!other) return null;
  const e1rm = sessionE1rm(other.sets) * (1 - tempoPenalty(other.tempo ?? null, tempo));
  if (!(e1rm > 0)) return null;
  const weight = roundToIncrement(epleyWeightForReps(e1rm, repsToFailure), increment, "down");
  return weight > 0 ? weight : null;
}

// ---- tier tempo defaults ---------------------------------------------------

/** Lifts that never get a tempo: deadlift patterns and the Olympic lifts. */
const NO_TEMPO_NAME =
  /\b(deadlift|rack pull|clean|snatch|jerk|olympic|good morning|farmer|carry|sled)\b/;
const MACHINE_BUCKETS: readonly EquipmentBucket[] = ["machine", "cable"];
const PULL_NAME = /\b(row|pulldown|pull down|lat pull|pull up|pull-up|chin up)\b/;

function normalizedName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export const ISOLATION_TEMPO = "3-1-1";
export const MACHINE_TEMPO = "2-0-1";

/**
 * The tempo PRP suggests for a lift by tier (issue #916), or null for none:
 * main lifts none (heavy, moved fast), machine compounds, rows and pulldowns
 * 2-0-1, isolation 3-1-1. Never for deadlifts, Olympic lifts or singles
 * (a target of one rep), whatever the tier.
 */
export function suggestedTempo(input: {
  exercise: TierExercise & { id: string };
  overrides?: TierOverrides | null;
  /** The routine's top rep target, to tell a single from working sets. */
  targetRepsHigh?: number | null;
}): string | null {
  const name = normalizedName(input.exercise.name);
  if (NO_TEMPO_NAME.test(name)) return null;
  if (input.targetRepsHigh != null && input.targetRepsHigh <= 1) return null;
  const tier: LiftTier = resolveLiftTier(input.exercise, input.overrides);
  if (tier === "accessory") return ISOLATION_TEMPO;
  if (tier === "secondary") {
    const bucket = normalizeEquipment(input.exercise.equipment);
    return MACHINE_BUCKETS.includes(bucket) || PULL_NAME.test(name) ? MACHINE_TEMPO : null;
  }
  return null;
}

/**
 * What "Apply suggested tempos" sets: each lift that has no tempo and has a
 * suggestion. A tempo already set is the user's and stays.
 */
export function suggestedTempoChanges(
  lifts: readonly {
    key: string;
    current: string | null | undefined;
    exercise: TierExercise & { id: string };
    targetRepsHigh?: number | null;
  }[],
  overrides?: TierOverrides | null,
): { key: string; tempo: string }[] {
  const changes: { key: string; tempo: string }[] = [];
  for (const lift of lifts) {
    if (tempoKey(lift.current) !== null) continue;
    const tempo = suggestedTempo({
      exercise: lift.exercise,
      overrides,
      targetRepsHigh: lift.targetRepsHigh,
    });
    if (tempo) changes.push({ key: lift.key, tempo });
  }
  return changes;
}
