import { type JimDatabase, db } from "@/lib/db/schema";
import { completeSet } from "@/lib/sessions/set-actions";
import {
  type LiveCardio,
  cardioInputToDistance,
  cardioProfile,
  liveElapsedMs,
  metersToDistance,
  resolveCurrentRows,
  roundPositionAt,
  roundsTotalSeconds,
} from "@jim/core";

/** GPS distance below this is a phone that never went anywhere. */
const MIN_GPS_METERS = 20;
/** A round cut shorter than this isn't worth logging. */
const MIN_ROUND_SECONDS = 10;

export interface LiveCardioValues {
  /** In the user's mi/km, as stored. */
  distance: number | null;
  durationSeconds: number | null;
  splitSeconds: number[] | null;
}

/** What a stopped run logs: GPS distance with its splits, else the distance typed in. */
export function liveCardioValues(live: LiveCardio, now: number): LiveCardioValues {
  const seconds = Math.round(liveElapsedMs(live, now) / 1000);
  const durationSeconds = seconds > 0 ? seconds : null;
  const typed = Number(live.typedDistance);
  if (live.typedDistance.trim() !== "" && Number.isFinite(typed) && typed > 0) {
    return {
      distance: cardioInputToDistance(typed, live.unit, cardioProfile(live.kind)),
      durationSeconds,
      splitSeconds: null,
    };
  }
  if (live.meters < MIN_GPS_METERS) return { distance: null, durationSeconds, splitSeconds: null };
  return {
    distance: metersToDistance(live.meters, live.unit),
    durationSeconds,
    splitSeconds: live.splits.length > 0 ? live.splits : null,
  };
}

async function loggedCount(sessionExerciseId: string, database: JimDatabase): Promise<number> {
  const rows = await database.sets.where("sessionExerciseId").equals(sessionExerciseId).toArray();
  return resolveCurrentRows(rows).filter((set) => !set.deletedAt).length;
}

// One log at a time: a round ending as End is tapped can't be saved twice.
let queue: Promise<unknown> = Promise.resolve();

function inTurn<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task);
  queue = run.catch(() => {});
  return run;
}

/**
 * Logs every finished round that isn't yet, counting the ones already saved,
 * so it's safe to call again after a reload or a failure.
 */
export function logFinishedRounds(
  userId: string,
  live: LiveCardio,
  now: number,
  database: JimDatabase = db,
): Promise<void> {
  const plan = live.rounds;
  if (!plan) return Promise.resolve();
  return inTurn(async () => {
    const { completed } = roundPositionAt(plan, liveElapsedMs(live, now));
    for (
      let index = await loggedCount(live.sessionExerciseId, database);
      index < completed;
      index++
    ) {
      await logSet(userId, live, index, { durationSeconds: plan.roundSeconds }, database);
    }
  });
}

/**
 * Logs whatever a stopped run or rounds session still owes. Returns when it
 * ended, which for rounds that finished while the phone slept is earlier
 * than now.
 */
export async function logLiveCardio(
  userId: string,
  live: LiveCardio,
  now: number,
  database: JimDatabase = db,
): Promise<Date> {
  const plan = live.rounds;
  if (plan) {
    await logFinishedRounds(userId, live, now, database);
    const elapsed = liveElapsedMs(live, now);
    const position = roundPositionAt(plan, elapsed);
    if (position.phase === "done") {
      const over = elapsed - roundsTotalSeconds(plan) * 1000;
      return new Date((live.pausedAt ?? now) - Math.max(0, over));
    }
    const partial = plan.roundSeconds - position.remaining;
    if (position.phase === "round" && partial >= MIN_ROUND_SECONDS) {
      await inTurn(async () => {
        const count = await loggedCount(live.sessionExerciseId, database);
        if (count !== position.completed) return;
        await logSet(userId, live, count, { durationSeconds: partial }, database);
      });
    }
    return new Date(now);
  }
  const values = liveCardioValues(live, now);
  if (values.durationSeconds != null) {
    await inTurn(async () => {
      const count = await loggedCount(live.sessionExerciseId, database);
      // Already saved by a try that failed later on (#530). A row in a
      // workout can have earlier sets, which this one follows.
      if (live.full && count > 0) return;
      await logSet(userId, live, count, values, database);
    });
  }
  return new Date(now);
}

async function logSet(
  userId: string,
  live: LiveCardio,
  setIndex: number,
  values: Partial<LiveCardioValues>,
  database: JimDatabase,
): Promise<void> {
  await completeSet(
    {
      userId,
      sessionExerciseId: live.sessionExerciseId,
      exerciseId: live.exerciseId,
      setIndex,
      kind: "working",
      weight: null,
      reps: null,
      ...values,
    },
    database,
  );
}
