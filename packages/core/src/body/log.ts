import { uuidv7 } from "../uuid";
import type { BodyMeasurementRow } from "../workouts/rows";
import type { WorkoutStore } from "../workouts/store";
import type { MeasurementKind, MeasurementUnit } from "./measurements";

/** `numeric(7, 2)` on the server: round here so the local row matches what syncs back. */
export function toStoredMeasurement(value: number): string {
  return String(Math.round(value * 100) / 100);
}

function sameLocalDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

/**
 * Logs one measurement. A day holds one entry per kind: logging again on a
 * day that already has one updates it instead of stacking a second point.
 */
export async function logMeasurement(
  store: WorkoutStore,
  input: {
    userId: string;
    kind: MeasurementKind;
    value: number;
    unit: MeasurementUnit;
    measuredAt: Date;
  },
): Promise<BodyMeasurementRow> {
  const sameDay = (await store.all("bodyMeasurements")).find(
    (row) =>
      row.kind === input.kind && !row.deletedAt && sameLocalDay(row.measuredAt, input.measuredAt),
  );
  const entity: BodyMeasurementRow = {
    id: sameDay?.id ?? uuidv7(),
    userId: input.userId,
    kind: input.kind,
    value: toStoredMeasurement(input.value),
    unit: input.unit,
    measuredAt: sameDay?.measuredAt ?? input.measuredAt,
    updatedAt: new Date(),
    deviceId: await store.deviceId(),
    deletedAt: null,
    serverSeq: sameDay?.serverSeq ?? 0,
  };
  await store.put("bodyMeasurements", entity);
  return entity;
}
