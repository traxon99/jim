export interface FocusExerciseCandidate {
  loggedSetCount: number;
  targetSetCount: number | null;
}

/**
 * Whether an exercise counts as done for focus-mode purposes: at or past its
 * target set count, or with at least one set logged when no target is set.
 */
export function isFocusExerciseComplete(candidate: FocusExerciseCandidate): boolean {
  return candidate.loggedSetCount >= (candidate.targetSetCount ?? 1);
}

/**
 * Which exercise "focus mode" should land on: the first one not yet at its
 * target set count (or with zero sets logged when no target is set), i.e.
 * the exercise the lifter is presumably mid-way through. Falls back to the
 * last exercise once everything is at or past target.
 */
export function resolveFocusedExerciseIndex(candidates: readonly FocusExerciseCandidate[]): number {
  if (candidates.length === 0) return 0;
  const index = candidates.findIndex((c) => !isFocusExerciseComplete(c));
  return index === -1 ? candidates.length - 1 : index;
}

/**
 * The exercise a Start set tap is for outside focus mode, so its tempo cues
 * play (issue #846, fix #886): `hintId` (the lift just given a tempo, or the one a
 * logged set points to next, e.g. a superset's next lift) while it still has
 * sets to go; else the first unfinished exercise from the one last logged
 * to, so lifts done out of order or left a set short don't hold the cues on
 * an earlier one; else the first unfinished one, as focus mode lands.
 */
export function resolveNextSetExerciseIndex(
  candidates: readonly (FocusExerciseCandidate & { id: string })[],
  options: { hintId: string | null; lastLoggedId: string | null },
): number {
  const open = (index: number) => {
    const candidate = candidates[index];
    return candidate != null && !isFocusExerciseComplete(candidate);
  };
  const hint = candidates.findIndex((c) => c.id === options.hintId);
  if (hint !== -1 && open(hint)) return hint;
  const last = candidates.findIndex((c) => c.id === options.lastLoggedId);
  if (last !== -1) {
    for (let index = last; index < candidates.length; index++) if (open(index)) return index;
  }
  return resolveFocusedExerciseIndex(candidates);
}
