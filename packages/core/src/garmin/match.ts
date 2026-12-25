import type { GarminActivityKind } from "./kinds";

interface Span {
  startedAt: Date;
  endedAt: Date;
}

function overlapMs(a: Span, b: Span): number {
  return (
    Math.min(a.endedAt.getTime(), b.endedAt.getTime()) -
    Math.max(a.startedAt.getTime(), b.startedAt.getTime())
  );
}

const length = (span: Span) => Math.max(1, span.endedAt.getTime() - span.startedAt.getTime());

/**
 * The workout an activity was recorded during (issue #966), by time. A
 * strength activity needs half of the shorter one shared, since a band is
 * often started late or stopped early. Cardio needs half of the longer one:
 * a warm-up jog inside an hour of lifting is its own run, not the workout.
 */
export function matchWorkout<T extends Span>(
  activity: { kind: GarminActivityKind; startedAt: Date; durationSeconds: number },
  workouts: readonly T[],
): T | null {
  const span = {
    startedAt: activity.startedAt,
    endedAt: new Date(activity.startedAt.getTime() + activity.durationSeconds * 1000),
  };
  const training = activity.kind === "strength" || activity.kind === "gym";
  let best: T | null = null;
  let bestOverlap = 0;
  for (const workout of workouts) {
    const overlap = overlapMs(span, workout);
    const against = training
      ? Math.min(length(span), length(workout))
      : Math.max(length(span), length(workout));
    if (overlap / against >= 0.5 && overlap > bestOverlap) {
      best = workout;
      bestOverlap = overlap;
    }
  }
  return best;
}
