import type { ExerciseRow, PersonalRecordRow, SessionExerciseRow, SetRow } from "@/lib/db/schema";
import {
  type CoopLift,
  type CoopPr,
  type CoopState,
  coopLiftKey,
  exerciseDisplayName,
} from "@jim/core";

// Builds this phone's co-op summary (issue #976) from the workout on screen:
// working sets only, the plan the workout screen itself counts against.

export interface CoopStateInput {
  units: "lb" | "kg";
  /** The workout's main lifts in order (no warm-up block). */
  items: readonly SessionExerciseRow[];
  exerciseById: ReadonlyMap<string, ExerciseRow>;
  /** Current, undeleted sets of this workout. */
  sets: readonly SetRow[];
  /** Working sets planned per session exercise, or null when unknown. */
  plannedById: ReadonlyMap<string, number | null>;
  /** The rest after a set of this session exercise, in seconds. */
  restSecondsFor: (sessionExerciseId: string) => number;
  finished: boolean;
  /** This user's records; the ones set by this workout's sets are shared. */
  records: readonly PersonalRecordRow[];
}

const MAX_PRS = 10;

export function buildCoopState(input: CoopStateInput): CoopState {
  const working = input.sets.filter((set) => !set.deletedAt && set.kind !== "warmup");
  const itemById = new Map(input.items.map((item) => [item.id, item]));
  const bySection = new Map<string, SetRow[]>();
  let last: SetRow | null = null;
  for (const set of working) {
    if (!itemById.has(set.sessionExerciseId)) continue;
    if (!last || set.completedAt > last.completedAt) last = set;
    const list = bySection.get(set.sessionExerciseId) ?? [];
    list.push(set);
    bySection.set(set.sessionExerciseId, list);
  }

  const keyById = new Map<string, string>();
  const nameById = new Map<string, string>();
  const lifts: CoopLift[] = [];
  let setsDone = 0;
  let setsPlanned: number | null = 0;
  let firstOpen: string | null = null;
  for (const item of input.items) {
    const exercise = input.exerciseById.get(item.exerciseId);
    const name = exercise ? exerciseDisplayName(exercise) : "Exercise";
    const key = coopLiftKey({ slug: exercise?.slug ?? null, name });
    keyById.set(item.id, key);
    nameById.set(item.id, name);
    const sets = (bySection.get(item.id) ?? []).sort((a, b) => a.setIndex - b.setIndex);
    const planned = input.plannedById.get(item.id) ?? null;
    setsDone += sets.length;
    setsPlanned = setsPlanned === null || planned === null ? null : setsPlanned + planned;
    if (firstOpen === null && (planned === null || sets.length < planned)) firstOpen = key;
    lifts.push({
      key,
      name,
      planned,
      sets: sets.map((set) => ({
        weight: set.weight == null ? null : Number(set.weight),
        reps: set.reps,
      })),
    });
  }

  const setById = new Map(working.map((set) => [set.id, set]));
  const prs: CoopPr[] = [];
  const seen = new Set<string>();
  for (const record of [...input.records].sort((a, b) => +b.achievedAt - +a.achievedAt)) {
    if (record.deletedAt || !record.setId || seen.has(record.setId)) continue;
    const set = setById.get(record.setId);
    const name = set ? nameById.get(set.sessionExerciseId) : undefined;
    if (!set || !name) continue;
    seen.add(record.setId);
    prs.push({
      id: set.id,
      lift: name,
      weight: set.weight == null ? null : Number(set.weight),
      reps: set.reps,
      at: set.completedAt.toISOString(),
    });
    if (prs.length >= MAX_PRS) break;
  }

  const lastKey = last ? (keyById.get(last.sessionExerciseId) ?? null) : null;
  const lastLift = lastKey ? lifts.find((lift) => lift.key === lastKey) : undefined;
  const lastDone =
    lastLift && lastLift.planned !== null && lastLift.sets.length >= lastLift.planned;
  return {
    units: input.units,
    setsDone,
    setsPlanned: setsPlanned && setsPlanned > 0 ? setsPlanned : null,
    // Still on the lift you last logged, until its sets are done.
    current: lastKey && !lastDone ? lastKey : (firstOpen ?? lastKey),
    lastSetAt: last ? last.completedAt.toISOString() : null,
    restSeconds: last ? input.restSecondsFor(last.sessionExerciseId) : 90,
    finished: input.finished,
    lifts,
    prs,
  };
}
