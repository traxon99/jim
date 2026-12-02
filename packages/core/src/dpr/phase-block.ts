/**
 * Rolling PRP phases (PRP v2, issue #917), the block facts every module
 * needs. A phase is a `dpr_blocks` row with `rolling` set: no planned end, a
 * deload week every 4–6 trained weeks or on fatigue (`blockDeloads`, issue
 * #915), and a forecast goal instead of a fixed one (`phase.ts`). It runs
 * until the lifter ends it, which writes the real end to `endsAt`; until
 * then `endsAt` holds `ROLLING_PHASE_END`, so every "has it ended?" test on
 * fixed blocks works on phases unchanged.
 */

/** A running phase's stored end: far enough out that nothing ever reaches it. */
export const ROLLING_PHASE_END = new Date("9000-01-01T00:00:00.000Z");

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_MS = 7 * DAY_MS;
/** The block's own deload week after its end (DPR_DELOAD_WEEK_DAYS). */
const END_DELOAD_MS = 7 * DAY_MS;

export interface PhaseBlockInfo {
  startedAt: Date;
  weeks: number;
  endsAt: Date;
  status: "active" | "deload" | "completed";
  /** Rows synced before the column existed have none: a fixed block. */
  rolling?: boolean | null;
}

export function isRollingPhase(block: Pick<PhaseBlockInfo, "rolling"> | null | undefined): boolean {
  return block?.rolling === true;
}

/** A rolling phase the lifter hasn't ended yet. */
export function isRunningPhase(block: Pick<PhaseBlockInfo, "rolling" | "endsAt">): boolean {
  return isRollingPhase(block) && block.endsAt.getTime() >= ROLLING_PHASE_END.getTime();
}

/** The week of the block `now` falls in, from 1; a fixed block's is capped at its length. */
export function blockWeekNumber(block: PhaseBlockInfo, now: Date): number {
  const week = Math.max(1, Math.floor((now.getTime() - block.startedAt.getTime()) / WEEK_MS) + 1);
  return isRollingPhase(block)
    ? Math.min(week, blockWeeksOf(block, now))
    : Math.min(block.weeks, week);
}

/**
 * How many weeks the block runs: a fixed block's length; a running phase's
 * weeks so far, this one included; an ended phase's weeks from its start to
 * its end (before its own deload week).
 */
export function blockWeeksOf(block: PhaseBlockInfo, now: Date): number {
  if (!isRollingPhase(block)) return block.weeks;
  const end = isRunningPhase(block)
    ? now.getTime() + 1
    : block.endsAt.getTime() - (block.status === "deload" ? END_DELOAD_MS : 0);
  return Math.max(1, Math.ceil((end - block.startedAt.getTime()) / WEEK_MS));
}

/** The block with `weeks` set to `blockWeeksOf`, for the week-numbered plans (mesocycle mode). */
export function withBlockWeeks<T extends PhaseBlockInfo>(block: T, now: Date): T {
  return isRollingPhase(block) ? { ...block, weeks: blockWeeksOf(block, now) } : block;
}
