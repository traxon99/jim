import type { ExperienceLevel } from "./goal";
import { DPR_DELOAD_WEEK_DAYS, type DprUserSettings } from "./lift-status";
import { type DprRotation, rotationWeekOf } from "./rotation";
import type { DprSnapshot } from "./snapshot";
import { detectFatigue, liftStallSignal } from "./stall";

/**
 * Volume-cut deload weeks (PRP v2, issue #915). A deload week keeps the load
 * and cuts the working sets about 40% (`deloadSets`, `DELOAD_RPE_CAP`). One
 * comes every 4–6 trained weeks of a block, or sooner, from the fourth week,
 * when the lifter-level fatigue flag (#913) fires. The block's last weeks are
 * left to the block's own deload week, offered on the recap.
 *
 * Like every PRP call, the schedule is replayed from set history and the
 * block, never stored (ADR-016). Fatigue is judged from the sessions before
 * each week starts, so a deload week holds still all week.
 */

export const DELOAD_TUNING = {
  /** Trained weeks between deloads, by the block's level. */
  everyWeeks: { novice: 6, intermediate: 5, advanced: 4 } as Readonly<
    Record<ExperienceLevel, number>
  >,
  /** Fatigue can call a deload once this many weeks have been trained since the last. */
  minWeeks: 3,
} as const;

/** Why a week is a deload week. */
export type DeloadReason =
  /** Its turn came round: 4–6 trained weeks since the last. */
  | "scheduled"
  /** The fatigue detector fired before the week started. */
  | "fatigue"
  /** The block's own deload week after its end. */
  | "block_end";

export interface DprDeloadWeek {
  /** The week's first day, YYYY-MM-DD, as the rotation counts weeks. */
  week: string;
  reason: DeloadReason;
}

export interface DprDeloadPlan {
  /** This week's deload, or null. */
  current: DprDeloadWeek | null;
  /** The block's deload weeks inside it so far, this one included, oldest first. */
  weeks: DprDeloadWeek[];
  /** The next scheduled deload week if fatigue doesn't call one sooner; null when the block ends first. */
  next: string | null;
  /** Trained weeks between scheduled deloads for this block. */
  everyWeeks: number;
  /** Trained weeks since the block started or the last deload, not counting this one. */
  weeksSince: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;

function dayToTime(day: string): number {
  return Date.parse(`${day}T12:00:00Z`);
}

function addDays(day: string, days: number): string {
  return new Date(dayToTime(day) + days * DAY_MS).toISOString().slice(0, 10);
}

export interface DeloadBlock {
  startedAt: Date;
  endsAt: Date;
  status: "active" | "deload" | "completed";
  experience: ExperienceLevel;
}

/**
 * The block's deload weeks, replayed week by week from its start. `fatigueAt`
 * says whether the lifter was fatigued going into `week`, judged from the
 * sessions on or after `since` (the day after the last deload, or null for
 * the whole history); it's asked only for weeks fatigue could call.
 */
export function deloadSchedule(input: {
  block: DeloadBlock;
  /** Days (YYYY-MM-DD) the block's lifts were trained. */
  trainedDays: readonly string[];
  /** Sick days (YYYY-MM-DD): their weeks don't count toward the next deload. */
  sickDays?: readonly string[];
  fatigueAt: (week: string, since: string | null) => boolean;
  weekStart: number;
  dayKeyOf: (date: Date) => string;
  now: Date;
}): DprDeloadPlan {
  const { block, weekStart, dayKeyOf, now } = input;
  const every = DELOAD_TUNING.everyWeeks[block.experience] ?? DELOAD_TUNING.everyWeeks.intermediate;
  const weekOf = (day: string) => rotationWeekOf(day, weekStart);
  const today = dayKeyOf(now);
  const startDay = dayKeyOf(block.startedAt);
  const endDay = dayKeyOf(block.endsAt);
  const currentWeek = weekOf(today);
  const firstWeek = weekOf(startDay <= today ? startDay : today);
  // The block's own deload week: nothing is derived from its week on.
  const blockDeloadWeek =
    block.status === "deload"
      ? weekOf(dayKeyOf(new Date(block.endsAt.getTime() - DPR_DELOAD_WEEK_DAYS * DAY_MS)))
      : null;
  const trainedWeeks = new Set(input.trainedDays.filter((day) => day >= startDay).map(weekOf));
  const sickWeeks = new Set((input.sickDays ?? []).map(weekOf));
  // A deload needs a full week of the block after it; one nearer the end is
  // left to the block's own deload week.
  const leavesAWeek = (week: string) => addDays(week, 14) <= endDay;

  const weeks: DprDeloadWeek[] = [];
  let current: DprDeloadWeek | null = null;
  let since = 0;
  let sinceDay: string | null = null;
  let week = firstWeek;
  for (; week <= currentWeek; week = addDays(week, 7)) {
    if (blockDeloadWeek !== null && week >= blockDeloadWeek) break;
    let reason: DeloadReason | null = null;
    if (block.status === "active" && leavesAWeek(week)) {
      if (since >= every) reason = "scheduled";
      else if (since >= DELOAD_TUNING.minWeeks && input.fatigueAt(week, sinceDay)) {
        reason = "fatigue";
      }
    }
    if (reason) {
      const deload = { week, reason };
      weeks.push(deload);
      if (week === currentWeek) current = deload;
      since = 0;
      sinceDay = addDays(week, 7);
      continue;
    }
    if (week < currentWeek && trainedWeeks.has(week) && !sickWeeks.has(week)) since++;
  }
  if (block.status === "deload" && now < block.endsAt)
    current = { week: currentWeek, reason: "block_end" };

  // Assuming every week from here is trained.
  let next: string | null = null;
  if (block.status === "active") {
    const candidate = addDays(currentWeek, 7 * (current ? every + 1 : Math.max(1, every - since)));
    if (leavesAWeek(candidate)) next = candidate;
  }
  return { current, weeks, next, everyWeeks: every, weeksSince: current ? 0 : since };
}

/**
 * A running block's deload weeks (issue #915), the one call the app, the MCP
 * server and `dpr_status` share. Fatigue is #913's lifter-level flag over the
 * block's lifts; `rotation` (this week's, computed without these deloads) lets
 * the stall test skip the weeks a lift was held.
 */
export function blockDeloads(input: {
  block: DeloadBlock;
  liftIds: readonly string[];
  snapshot: DprSnapshot;
  settings: Pick<DprUserSettings, "experience">;
  rotation: DprRotation | null;
  weekStart: number | null | undefined;
  dayKeyOf: (date: Date) => string;
  now: Date;
}): DprDeloadPlan {
  const { block, snapshot, dayKeyOf } = input;
  const weekStart = input.weekStart ?? 0;
  const ids = new Set(input.liftIds);
  const days = snapshot.history
    .filter((entry) => ids.has(entry.exerciseId))
    .map((entry) => dayKeyOf(entry.date));
  const pushedOf = new Map(input.rotation?.lifts.map((lift) => [lift.exerciseId, lift]));

  return deloadSchedule({
    block,
    trainedDays: days,
    sickDays: snapshot.sickDays,
    weekStart,
    dayKeyOf,
    now: input.now,
    fatigueAt: (week, since) => {
      // One history per week, so the RPE bias is learned once for every lift.
      const history = snapshot.history.filter((entry) => {
        const day = dayKeyOf(entry.date);
        return day < week && (since === null || day >= since);
      });
      const at = new Date(dayToTime(week));
      const before = { ...snapshot, history };
      const signals = new Map(
        input.liftIds.map((id) => {
          const entry = pushedOf.get(id);
          return [
            id,
            liftStallSignal({
              snapshot: before,
              exerciseId: id,
              settings: input.settings,
              rotation:
                input.rotation?.rotating && entry
                  ? {
                      pushedWeeks: entry.pushedWeeks,
                      since: block.startedAt,
                      weekOf: (date) => rotationWeekOf(dayKeyOf(date), weekStart),
                    }
                  : null,
              now: at,
            }),
          ];
        }),
      );
      return detectFatigue(signals).fatigue.fatigue;
    },
  });
}
