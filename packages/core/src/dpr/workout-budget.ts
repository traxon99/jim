import { PRP_MAX_ADDED_SETS_PER_WORKOUT } from "./presets";

/**
 * Who gets PRP's added sets first when a workout has more asks than
 * `PRP_MAX_ADDED_SETS_PER_WORKOUT` (issue #964): a volume rung (a stalled
 * lift's plateau fix), then lifts this week's rotation pushes, then other
 * PRP lifts, then the rest of the workout.
 */
export type AddedSetPriority = "rung" | "pushed" | "focused" | "other";

const PRIORITY_ORDER: readonly AddedSetPriority[] = ["rung", "pushed", "focused", "other"];

export interface AddedSetAsk {
  /** Working sets PRP wants to add to the lift today, over the routine's. */
  extra: number;
  priority: AddedSetPriority;
}

/**
 * How many of each lift's asked-for sets the workout gets, in the asks'
 * order. Sets go out one at a time by priority, then workout order, so two
 * lifts asking for a set each beat one lift asking for two.
 */
export function budgetAddedSets(
  asks: readonly AddedSetAsk[],
  budget: number = PRP_MAX_ADDED_SETS_PER_WORKOUT,
): number[] {
  const granted = asks.map(() => 0);
  const order = asks
    .map((ask, index) => ({ index, rank: PRIORITY_ORDER.indexOf(ask.priority) }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map((entry) => entry.index);
  let left = Math.max(0, Math.floor(budget));
  let gave = true;
  while (left > 0 && gave) {
    gave = false;
    for (const index of order) {
      if (left === 0) break;
      const want = Math.max(0, Math.floor(asks[index]?.extra ?? 0));
      if ((granted[index] ?? 0) < want) {
        granted[index] = (granted[index] ?? 0) + 1;
        left -= 1;
        gave = true;
      }
    }
  }
  return granted;
}
