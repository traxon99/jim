"use client";

import { type RoutineRow, db } from "@/lib/db/schema";
import { type DprCallInfo, type DprContext, dprCallsForRoutine } from "@/lib/dpr/calls";
import { useDprContext } from "@/lib/dpr/use-dpr-calls";
import { useToday } from "@/lib/pwa/use-today";
import { DEFAULT_SETTINGS } from "@/lib/settings";
import {
  type ReminderTime,
  buildRoutineShare,
  estimateRoutineMinutes,
  exerciseHeading,
  isWarmupRoutine,
  nightBeforeBody,
  nightBeforeTitle,
  parseReminderTime,
  planNightBeforeReminders,
  programEndDate,
  sickDayKeys,
  smartReminderTime,
} from "@jim/core";
import { useLiveQuery } from "dexie-react-hooks";
import { useMemo } from "react";

/** One "Tomorrow's workout" reminder as the sheet lists it and the server sends it. */
export interface PlannedNightBefore {
  forDay: string;
  /** The training day, local midnight. */
  day: Date;
  routine: RoutineRow;
  remindAt: Date;
  /** The lead PRP target, e.g. "Barbell Row 160 × 8 ↑", or null. */
  target: string | null;
  title: string;
  body: string;
}

export interface NightBeforePlan {
  /** Smart when the user hasn't set a time. */
  smart: boolean;
  /** The time in use: the set one, else Smart's. */
  time: ReminderTime;
  /** Smart's pick, shown on the sheet either way. */
  smartTime: ReminderTime;
  reminders: PlannedNightBefore[];
  /** False with no active weekly program: nothing to remind about. */
  weekly: boolean;
}

const CALL_ARROWS: Partial<Record<DprCallInfo["decision"]["call"], string>> = {
  increase: "↑",
  hold: "→",
  deload: "↓",
};

function formatWeight(weight: number): string {
  return Number.isInteger(weight) ? String(weight) : weight.toFixed(1).replace(/\.0$/, "");
}

/** "Barbell Row 160 × 8 ↑" for the first lift PRP has a weight for. */
function leadTarget(context: DprContext | null, calls: readonly DprCallInfo[]): string | null {
  if (!context) return null;
  const call = calls.find((info) => info.decision.weight !== null);
  if (!call || call.decision.weight === null) return null;
  const exercise = context.exercises.get(call.exerciseId);
  const name = exercise ? exerciseHeading(exercise).title : "Lift";
  let text = `${name} ${formatWeight(call.decision.weight)}`;
  if (call.decision.targetReps !== null) text += ` × ${call.decision.targetReps}`;
  const arrow = CALL_ARROWS[call.decision.call];
  if (arrow) text += ` ${arrow}`;
  return text;
}

/**
 * The next week of "Tomorrow's workout" reminders (issue #1036) for the
 * active weekly program, live. Undefined while loading. Planned whether or
 * not the switch is on, so the sheet can show what it would send.
 */
export function useNightBeforePlan(): NightBeforePlan | undefined {
  const today = useToday();
  const dprContext = useDprContext();
  const data = useLiveQuery(async () => {
    const settings = (await db.settings.get("me")) ?? DEFAULT_SETTINGS;
    const program = (await db.programs.toArray()).find((p) => p.isActive && !p.deletedAt) ?? null;
    const [items, sessions, routines, routineExercises, exercises, sickDays] = await Promise.all([
      program
        ? db.programRoutines.where("programId").equals(program.id).toArray()
        : Promise.resolve([]),
      db.sessions.toArray(),
      db.routines.toArray(),
      db.routineExercises.toArray(),
      db.exercises.toArray(),
      db.sickDays.toArray(),
    ]);
    return { settings, program, items, sessions, routines, routineExercises, exercises, sickDays };
  }, [today]);

  return useMemo(() => {
    if (!data) return undefined;
    const { settings, program, items, sessions, routines, routineExercises, exercises } = data;
    const smartTime = smartReminderTime(sessions);
    const setTime = parseReminderTime(settings.nightBeforeTime);
    const time = setTime ?? smartTime;
    const base = { smart: setTime === null, time, smartTime };
    if (!program || program.mode !== "weekly") return { ...base, reminders: [], weekly: false };

    const live = new Map(
      routines.filter((r) => !r.deletedAt && !isWarmupRoutine(r)).map((r) => [r.id, r]),
    );
    const planned = planNightBeforeReminders({
      mode: program.mode,
      items: items.filter((item) => item.routineId === null || live.has(item.routineId)),
      sessions,
      sickDays: new Set(sickDayKeys(data.sickDays)),
      time,
      now: new Date(),
      endsAt: programEndDate(program),
    });
    const source = { units: settings.units, routines, routineExercises, exercises };
    const reminders = planned.flatMap((entry): PlannedNightBefore[] => {
      const routine = live.get(entry.routineId);
      if (!routine) return [];
      const lifts = routineExercises.filter(
        (item) => item.routineId === routine.id && !item.deletedAt,
      );
      const snapshot = buildRoutineShare(routine.id, source);
      const minutes = snapshot ? estimateRoutineMinutes(snapshot, 0) : null;
      const target =
        settings.nightBeforePrp !== false && dprContext
          ? leadTarget(dprContext, dprCallsForRoutine(dprContext, lifts))
          : null;
      const [y, m, d] = entry.forDay.split("-").map(Number) as [number, number, number];
      return [
        {
          forDay: entry.forDay,
          day: new Date(y, m - 1, d),
          routine,
          remindAt: entry.remindAt,
          target,
          title: nightBeforeTitle(routine.name),
          body: nightBeforeBody({ target, lifts: lifts.length, minutes }),
        },
      ];
    });
    return { ...base, reminders, weekly: true };
  }, [data, dprContext]);
}
