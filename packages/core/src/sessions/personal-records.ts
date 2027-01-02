import { estimateOneRepMax } from "../one-rep-max";

/** Mirrors `pr_kind` in packages/db's schema. */
export type PrKind = "1rm" | "weight" | "volume" | "reps_at_weight";

/**
 * Whether a PR kind is shown as a PR outside the PR page: the 🎉 on a set
 * mid-workout, PR chips and PR counts on summaries and history. The estimated
 * 1RM is (issue #389), and so are reps at a weight, which is only ever
 * detected for bodyweight movements where reps are the progress (issue #705).
 * The other kinds are still detected and recorded, and the PR page lists them
 * all.
 */
export function isVisiblePrKind(kind: PrKind): boolean {
  return kind === "1rm" || kind === "reps_at_weight";
}

/**
 * The ids of exercises that earn reps-at-weight PRs. Before issue #354 those
 * rows were also recorded for loaded exercises; they stay hidden.
 */
export function repsAtWeightExerciseIds(
  exercises: ReadonlyArray<{ id: string; trackingType?: string | null }>,
): Set<string> {
  return new Set(exercises.filter((e) => tracksRepsAtWeight(e.trackingType)).map((e) => e.id));
}

/**
 * Whether a stored PR row is shown outside the PR page: `isVisiblePrKind`,
 * except a reps-at-weight row only counts for an exercise in `repsExerciseIds`
 * (`repsAtWeightExerciseIds`), so legacy rows on loaded lifts stay hidden.
 */
export function isVisiblePr(
  pr: { kind: PrKind; exerciseId: string },
  repsExerciseIds: ReadonlySet<string>,
): boolean {
  if (pr.kind === "reps_at_weight") return repsExerciseIds.has(pr.exerciseId);
  return isVisiblePrKind(pr.kind);
}

/**
 * How many visible PR rows (`isVisiblePr`) belong to the given sets. Counts
 * rows, not distinct sets: one set can beat several kinds at once. Deleted
 * rows and rows without a set don't count. Shared by the app and the MCP
 * server so their PR counts can't drift (issue #510).
 */
export function countVisiblePrs(
  prRows: ReadonlyArray<{
    setId: string | null;
    kind: PrKind;
    exerciseId: string;
    deletedAt?: Date | null;
  }>,
  setIds: ReadonlySet<string>,
  repsExerciseIds: ReadonlySet<string>,
): number {
  let count = 0;
  for (const pr of prRows) {
    if (pr.deletedAt || !pr.setId || !isVisiblePr(pr, repsExerciseIds)) continue;
    if (setIds.has(pr.setId)) count++;
  }
  return count;
}

export interface PrCandidate {
  kind: PrKind;
  value: number;
}

/**
 * The best-ever values a new set is compared against, computed straight
 * from set history rather than the `personal_records` cache — that table is
 * "a derived cache, recomputable from `sets` alone" (docs/ARCHITECTURE.md
 * §4), and detection needs to be correct even before the cache has ever
 * been written.
 */
export interface PriorBests {
  /** Best estimated one-rep max ever, for any weight/rep combination. */
  oneRepMax: number;
  /** Heaviest weight ever lifted, regardless of reps. */
  weight: number;
  /** Highest single-set volume (weight * reps) ever. */
  volume: number;
  /** Best reps ever done at an exact weight, keyed by `weight.toFixed(2)`. */
  repsAtWeight: Readonly<Record<string, number>>;
}

export const EMPTY_PRIOR_BESTS: PriorBests = {
  oneRepMax: 0,
  weight: 0,
  volume: 0,
  repsAtWeight: {},
};

export interface WeightRepsSet {
  weight: number | null;
  reps: number | null;
}

/**
 * Whether an exercise's tracking type earns "most reps at a weight" PRs.
 * Only bodyweight movements do: for anything loaded, reps top out well
 * before the count means much, so a new rep best at some weight is noise
 * next to 1RM, weight and volume (issue #354).
 */
export function tracksRepsAtWeight(trackingType: string | null | undefined): boolean {
  return trackingType === "bodyweight" || trackingType === "weighted_bodyweight";
}

export interface DetectOptions {
  /** Also consider `reps_at_weight` PRs — see `tracksRepsAtWeight`. */
  repsAtWeight: boolean;
}

function weightKey(weight: number): string {
  return weight.toFixed(2);
}

/**
 * Folds a history of sets (already resolved to their current, non-deleted
 * version — see `resolveCurrentRows`) into the running bests used for PR
 * detection. Only weight+reps sets participate; a tracking type without
 * both (time, distance, bodyweight) never produces a PR here.
 */
export function computePriorBests(history: readonly WeightRepsSet[]): PriorBests {
  const bests = { ...EMPTY_PRIOR_BESTS, repsAtWeight: {} };
  for (const set of history) foldIntoPriorBests(bests, set);
  return bests;
}

/**
 * Adds one set to running bests in place, so a walk through a whole history
 * in order (`recomputePersonalRecords`) needn't fold every earlier set again
 * for each one.
 */
export function foldIntoPriorBests(
  bests: {
    oneRepMax: number;
    weight: number;
    volume: number;
    repsAtWeight: Record<string, number>;
  },
  set: WeightRepsSet,
): void {
  if (set.reps == null || set.reps <= 0) return;
  const { repsAtWeight } = bests;
  if (set.weight == null || set.weight <= 0) {
    repsAtWeight[weightKey(0)] = Math.max(repsAtWeight[weightKey(0)] ?? 0, set.reps);
    return;
  }
  bests.oneRepMax = Math.max(bests.oneRepMax, estimateOneRepMax(set.weight, set.reps));
  bests.weight = Math.max(bests.weight, set.weight);
  bests.volume = Math.max(bests.volume, set.weight * set.reps);
  const key = weightKey(set.weight);
  repsAtWeight[key] = Math.max(repsAtWeight[key] ?? 0, set.reps);
}

/**
 * Which PR kinds a just-completed set achieves against `prior` — the bests
 * from every earlier set for this exercise, this session's included (a set
 * can beat a PR that an earlier set in the same workout just set).
 * `reps_at_weight` is only considered when `options.repsAtWeight` is set.
 */
export function detectPersonalRecords(
  set: WeightRepsSet,
  prior: PriorBests,
  options: DetectOptions,
): PrCandidate[] {
  const { weight: rawWeight, reps: setReps } = set;
  if (setReps == null || setReps <= 0) return [];
  const loaded = rawWeight != null && rawWeight > 0;
  if (!loaded && !options.repsAtWeight) return [];
  const weight = loaded ? rawWeight : 0;

  const candidates: PrCandidate[] = [];

  if (loaded) {
    const oneRepMax = estimateOneRepMax(weight, setReps);
    if (oneRepMax > prior.oneRepMax) candidates.push({ kind: "1rm", value: oneRepMax });

    if (weight > prior.weight) candidates.push({ kind: "weight", value: weight });

    const volume = weight * setReps;
    if (volume > prior.volume) candidates.push({ kind: "volume", value: volume });
  }

  if (!options.repsAtWeight) return candidates;

  // A reps PR at this weight only counts if no earlier set was at least as
  // heavy for at least as many reps (issue #352) — otherwise any lighter
  // weight never used before, like 150×8 after 160×8, reads as a PR.
  const outdone = Object.entries(prior.repsAtWeight).some(
    ([key, reps]) => Number(key) >= weight && reps >= setReps,
  );
  if (!outdone) candidates.push({ kind: "reps_at_weight", value: setReps });

  return candidates;
}
