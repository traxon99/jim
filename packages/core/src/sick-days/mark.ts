import { isDayKey } from "../injuries/days";
import { uuidv7 } from "../uuid";
import type { SickDayRow } from "../workouts/rows";
import type { WorkoutStore } from "../workouts/store";
import { SICK_DAY_NOTE_MAX } from "./days";

export interface MarkSickDayInput {
  userId: string;
  /** YYYY-MM-DD. */
  day: string;
  /** The user's local day, YYYY-MM-DD; a sick day can't be in the future. */
  today: string;
  note?: string | null;
}

function cleanNote(note: string | null | undefined): string | null {
  const trimmed = note?.trim() ?? "";
  return trimmed === "" ? null : trimmed.slice(0, SICK_DAY_NOTE_MAX);
}

const liveRowsFor = async (store: WorkoutStore, day: string): Promise<SickDayRow[]> =>
  (await store.all("sickDays")).filter((row) => row.day === day && !row.deletedAt);

/** Marks `day` as sick; marking a day that's already sick updates its note. */
export async function markSickDay(
  store: WorkoutStore,
  input: MarkSickDayInput,
): Promise<SickDayRow> {
  if (!isDayKey(input.day)) throw new Error("Pick a day");
  if (input.day > input.today) throw new Error("A sick day can't be in the future");
  const note = cleanNote(input.note);
  const now = new Date();
  const deviceId = await store.deviceId();
  const existing = (await liveRowsFor(store, input.day)).sort(
    (a, b) => b.updatedAt.getTime() - a.updatedAt.getTime(),
  )[0];
  if (existing) {
    if (input.note === undefined || existing.note === note) return existing;
    const entity: SickDayRow = { ...existing, note, updatedAt: now, deviceId };
    await store.put("sickDays", entity);
    return entity;
  }
  const entity: SickDayRow = {
    id: uuidv7(),
    userId: input.userId,
    day: input.day,
    note,
    createdAt: now,
    updatedAt: now,
    deviceId,
    deletedAt: null,
    serverSeq: 0,
  };
  await store.put("sickDays", entity);
  return entity;
}

/** Unmarks `day`: tombstones every live row for it (two devices may each have marked it). */
export async function unmarkSickDay(store: WorkoutStore, day: string): Promise<void> {
  const rows = await liveRowsFor(store, day);
  if (rows.length === 0) return;
  const now = new Date();
  const deviceId = await store.deviceId();
  for (const row of rows) {
    await store.put("sickDays", { ...row, deletedAt: now, updatedAt: now, deviceId });
  }
}
