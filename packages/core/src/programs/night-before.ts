import { dayKey } from "../injuries/days";
import type { ProgramItemLike, SessionLike } from "./next-workout";

/**
 * "Tomorrow's workout" reminders (issue #1036): a push the evening before
 * each training day of the active weekly program. The phone plans the next
 * week of them from its local data and hands the list to the server, which
 * schedules each one.
 */

/** A local time of day. */
export interface ReminderTime {
  hour: number;
  minute: number;
}

/** What Smart picks with no workouts to learn from. */
export const DEFAULT_REMINDER_TIME: ReminderTime = { hour: 20, minute: 0 };

/** Smart stays in the evening: never before 7 PM, never after 9:30 PM. */
const SMART_EARLIEST = 19 * 60;
const SMART_LATEST = 21 * 60 + 30;
/** Smart reminds this long after the time of day you usually start. */
const SMART_OFFSET_MINUTES = 120;
/** How many recent workouts Smart looks at. */
const SMART_SAMPLE = 10;
/** How far ahead the phone plans. */
export const NIGHT_BEFORE_DAYS = 7;

const TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** Parses a stored "HH:MM", or null (Smart, or a malformed value). */
export function parseReminderTime(value: string | null | undefined): ReminderTime | null {
  const match = value ? TIME_PATTERN.exec(value) : null;
  if (!match) return null;
  return { hour: Number(match[1]), minute: Number(match[2]) };
}

/** "20:30", the stored form. */
export function formatReminderValue(time: ReminderTime): string {
  return `${String(time.hour).padStart(2, "0")}:${String(time.minute).padStart(2, "0")}`;
}

/** "8 PM", "8:30 PM". */
export function formatReminderTime(time: ReminderTime): string {
  const suffix = time.hour < 12 ? "AM" : "PM";
  const hour = time.hour % 12 === 0 ? 12 : time.hour % 12;
  return time.minute === 0
    ? `${hour} ${suffix}`
    : `${hour}:${String(time.minute).padStart(2, "0")} ${suffix}`;
}

/**
 * The time of day you usually start a workout: the median local start of
 * your last ten finished ones. Null with none.
 */
export function usualStartMinutes(sessions: readonly SessionLike[]): number | null {
  const starts = sessions
    .filter((session) => !session.deletedAt && session.endedAt !== null)
    .sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime())
    .slice(0, SMART_SAMPLE)
    .map((session) => session.startedAt.getHours() * 60 + session.startedAt.getMinutes())
    .sort((a, b) => a - b);
  if (starts.length === 0) return null;
  const mid = Math.floor(starts.length / 2);
  return starts.length % 2 === 1
    ? (starts[mid] as number)
    : Math.round(((starts[mid - 1] as number) + (starts[mid] as number)) / 2);
}

/**
 * Smart's reminder time: about two hours after you usually start, rounded to
 * a quarter hour and kept between 7 and 9:30 PM, else 8 PM.
 */
export function smartReminderTime(sessions: readonly SessionLike[]): ReminderTime {
  const usual = usualStartMinutes(sessions);
  if (usual === null) return DEFAULT_REMINDER_TIME;
  const rounded = Math.round((usual + SMART_OFFSET_MINUTES) / 15) * 15;
  const minutes = Math.min(SMART_LATEST, Math.max(SMART_EARLIEST, rounded));
  return { hour: Math.floor(minutes / 60), minute: minutes % 60 };
}

export interface NightBeforeReminder<T extends ProgramItemLike = ProgramItemLike> {
  /** The training day, YYYY-MM-DD local. */
  forDay: string;
  item: T & { routineId: string };
  routineId: string;
  /** When the push goes out: the evening before `forDay`. */
  remindAt: Date;
}

/**
 * The reminders for the next week of a weekly program: one the evening
 * before each day with a routine on it, in order. Skipped: rest days, sick
 * days, days after the program's planned end, a routine already done on the
 * evening it would be reminded (you trained early), and any reminder whose
 * time has passed. A sequence program has no fixed days, so it gets none.
 */
export function planNightBeforeReminders<T extends ProgramItemLike>(input: {
  mode: "sequence" | "weekly";
  items: readonly T[];
  sessions: readonly SessionLike[];
  /** Sick days, YYYY-MM-DD. */
  sickDays: ReadonlySet<string>;
  time: ReminderTime;
  now: Date;
  /** The program's planned end (programEndDate), or null when open-ended. */
  endsAt?: Date | null;
  days?: number;
}): NightBeforeReminder<T>[] {
  if (input.mode !== "weekly") return [];
  const live = input.items
    .filter((item): item is T & { routineId: string } => !item.deletedAt && item.routineId !== null)
    .filter((item) => item.weekday !== null)
    .sort((a, b) => a.position - b.position);
  const done = input.sessions.filter(
    (session) => !session.deletedAt && session.endedAt !== null && session.routineId !== null,
  );
  const reminders: NightBeforeReminder<T>[] = [];
  const { now } = input;
  for (let offset = 1; offset <= (input.days ?? NIGHT_BEFORE_DAYS); offset += 1) {
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset);
    const forDay = dayKey(day);
    if (input.sickDays.has(forDay)) continue;
    if (input.endsAt && day.getTime() >= input.endsAt.getTime()) continue;
    const item = live.find((entry) => entry.weekday === day.getDay());
    if (!item) continue;
    const remindAt = new Date(
      day.getFullYear(),
      day.getMonth(),
      day.getDate() - 1,
      input.time.hour,
      input.time.minute,
    );
    if (remindAt.getTime() <= now.getTime()) continue;
    const eve = dayKey(remindAt);
    const trainedEarly = done.some(
      (session) => session.routineId === item.routineId && dayKey(session.startedAt) === eve,
    );
    if (trainedEarly) continue;
    reminders.push({ forDay, item, routineId: item.routineId, remindAt });
  }
  return reminders;
}

/** "Pull Day tomorrow". */
export function nightBeforeTitle(routineName: string): string {
  return `${routineName} tomorrow`;
}

/**
 * The push's one line: the lead PRP target when there is one, then how many
 * lifts and about how long, e.g. "Barbell Row 160 × 8 ↑ · 4 lifts · ~50 min".
 */
export function nightBeforeBody(input: {
  target: string | null;
  lifts: number;
  minutes: number | null;
}): string {
  const parts: string[] = [];
  if (input.target) parts.push(input.target);
  if (input.lifts > 0) parts.push(`${input.lifts} ${input.lifts === 1 ? "lift" : "lifts"}`);
  if (input.minutes !== null) parts.push(`~${input.minutes} min`);
  return parts.join(" · ");
}
