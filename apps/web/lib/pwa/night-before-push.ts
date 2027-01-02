// "Tomorrow's workout" reminders (issue #1036). Pure request/payload
// validation, shared by POST /api/push/night-before (which schedules them)
// and /api/push/night-before/fire (the delayed callback), the same split as
// workout-idle-push.ts.

import { isDayKey } from "@jim/core";

/** The phone plans a week ahead; a little slack for a day that spans a DST change. */
const MAX_AHEAD_MS = 9 * 24 * 60 * 60 * 1000;
/** Allowance for the phone's clock running behind the server's. */
const PAST_TOLERANCE_MS = 60_000;
/** More than a week and a bit of days is a malformed list. */
export const MAX_NIGHT_BEFORE_REMINDERS = 8;
const MAX_TEXT = 200;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface NightBeforeReminderInput {
  /** The training day, YYYY-MM-DD local. */
  forDay: string;
  routineId: string | null;
  /** ISO timestamp the push goes out. */
  remindAt: string;
  title: string;
  body: string;
}

export interface NightBeforeSchedulePayload {
  /** This device's push subscription endpoint: only this device gets the pushes. */
  endpoint: string;
  reminders: NightBeforeReminderInput[];
}

export interface ParsedNightBeforeReminder {
  forDay: string;
  routineId: string | null;
  remindAt: Date;
  title: string;
  body: string;
}

/** What the delayed message carries back to the fire route. */
export interface NightBeforeFirePayload {
  userId: string;
  forDay: string;
  remindAt: string;
}

export function nightBeforeFireUrl(requestUrl: string): string {
  return new URL("/api/push/night-before/fire", requestUrl).href;
}

function isText(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= MAX_TEXT;
}

function parseReminder(value: unknown, now: Date): ParsedNightBeforeReminder | null {
  if (typeof value !== "object" || value === null) return null;
  const { forDay, routineId, remindAt, title, body } = value as Record<string, unknown>;
  if (typeof forDay !== "string" || !isDayKey(forDay)) return null;
  if (routineId !== null && (typeof routineId !== "string" || !UUID.test(routineId))) return null;
  if (typeof remindAt !== "string" || !isText(title) || typeof body !== "string") return null;
  if (body.length > MAX_TEXT) return null;
  const at = new Date(remindAt);
  if (Number.isNaN(at.getTime())) return null;
  const ahead = at.getTime() - now.getTime();
  if (ahead < -PAST_TOLERANCE_MS || ahead > MAX_AHEAD_MS) return null;
  return { forDay, routineId, remindAt: at, title, body };
}

/** Validates the body, or returns null when it's malformed or out of range. */
export function parseNightBeforeSchedule(
  body: unknown,
  now: Date,
): { endpoint: string; reminders: ParsedNightBeforeReminder[] } | null {
  if (typeof body !== "object" || body === null) return null;
  const { endpoint, reminders } = body as Record<string, unknown>;
  if (typeof endpoint !== "string" || endpoint.length === 0) return null;
  if (!Array.isArray(reminders) || reminders.length > MAX_NIGHT_BEFORE_REMINDERS) return null;
  const parsed: ParsedNightBeforeReminder[] = [];
  const days = new Set<string>();
  for (const entry of reminders) {
    const reminder = parseReminder(entry, now);
    if (!reminder || days.has(reminder.forDay)) return null;
    days.add(reminder.forDay);
    parsed.push(reminder);
  }
  return { endpoint, reminders: parsed };
}

export function isNightBeforeFirePayload(body: unknown): body is NightBeforeFirePayload {
  if (typeof body !== "object" || body === null) return false;
  const { userId, forDay, remindAt } = body as Record<string, unknown>;
  return (
    typeof userId === "string" &&
    userId.length > 0 &&
    typeof forDay === "string" &&
    isDayKey(forDay) &&
    typeof remindAt === "string" &&
    !Number.isNaN(new Date(remindAt).getTime())
  );
}
