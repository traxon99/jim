import { mutate } from "@/lib/db/mutate";
import { type BodyMeasurementRow, type JimDatabase, type OutboxEntry, db } from "@/lib/db/schema";
import { getCachedSettings, patchSettings } from "@/lib/settings";
import { getDeviceId } from "@/lib/sync/engine";
import { readAppleHealthWeights } from "./apple-health";
import { BODYWEIGHT_KIND, bodyweightSeries, isLiveBodyweight, isOwnMeasurement } from "./series";

import {
  GARMIN_DEVICE_ID,
  type ImportedWeight,
  type MeasurementKind,
  type MeasurementUnit,
  type ParsedWeightCsv,
  type WeightCsvFormat,
  type WeightUnit,
  parseWeightCsv,
  uuidv7,
  weightEntryKey,
} from "@jim/core";

export {
  type BodyweightPoint,
  type MeasurementPoint,
  bodyweightLookup,
  bodyweightOnDate,
  bodyweightSeries,
  isOwnMeasurement,
  measurementSeries,
} from "./series";

/**
 * Bodyweight over time (issue #377), and body measurements alongside it
 * (issue #249). Each entry is a `body_measurements` row (kind "bodyweight",
 * "waist", …), written through the outbox like everything else the phone
 * logs, so it syncs. Rows keep the unit they were entered in; readers
 * convert to the user's current units.
 */

/** `numeric(7, 2)` on the server: round here so the local row matches what syncs back. */
function toStoredValue(value: number): string {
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
  input: {
    userId: string;
    kind: MeasurementKind;
    value: number;
    unit: MeasurementUnit;
    measuredAt: Date;
  },
  database: JimDatabase = db,
): Promise<BodyMeasurementRow> {
  const deviceId = await getDeviceId(database);
  const now = new Date();
  const rows = await database.bodyMeasurements.toArray();
  const sameDay = rows.find(
    (row) =>
      row.kind === input.kind && !row.deletedAt && sameLocalDay(row.measuredAt, input.measuredAt),
  );
  const entity: BodyMeasurementRow = {
    id: sameDay?.id ?? uuidv7(),
    userId: input.userId,
    kind: input.kind,
    value: toStoredValue(input.value),
    unit: input.unit,
    measuredAt: sameDay?.measuredAt ?? input.measuredAt,
    updatedAt: now,
    deviceId,
    deletedAt: null,
    serverSeq: sameDay?.serverSeq ?? 0,
  };
  await mutate("bodyMeasurements", entity, database);
  return entity;
}

/** Logs a weigh-in; see `logMeasurement`. */
export function logBodyweight(
  input: { userId: string; value: number; unit: WeightUnit; measuredAt: Date },
  database: JimDatabase = db,
): Promise<BodyMeasurementRow> {
  return logMeasurement({ ...input, kind: BODYWEIGHT_KIND }, database);
}

/**
 * Who a delete or its undo is written as. A weigh-in from Garmin stays marked
 * as Garmin's: that mark is its source label, and what keeps it from Claude
 * and leaderboards (issue #966).
 */
async function writerOf(row: BodyMeasurementRow, database: JimDatabase): Promise<string> {
  return row.deviceId === GARMIN_DEVICE_ID ? GARMIN_DEVICE_ID : getDeviceId(database);
}

/** Tombstones any measurement row, weigh-ins included. */
export async function deleteMeasurement(
  row: BodyMeasurementRow,
  database: JimDatabase = db,
): Promise<BodyMeasurementRow> {
  const now = new Date();
  const deleted = {
    ...row,
    deletedAt: now,
    updatedAt: now,
    deviceId: await writerOf(row, database),
  };
  await mutate("bodyMeasurements", deleted, database);
  return deleted;
}

/** Undoes a `deleteMeasurement` (#520): the same row, live again, as a newer write. */
export async function restoreMeasurement(
  deleted: BodyMeasurementRow,
  database: JimDatabase = db,
): Promise<void> {
  await mutate(
    "bodyMeasurements",
    {
      ...deleted,
      deletedAt: null,
      updatedAt: new Date(),
      deviceId: await writerOf(deleted, database),
    },
    database,
  );
}

/**
 * Keeps Settings' single "current bodyweight" (what strength standards
 * read) in step with the latest weigh-in. Best-effort: offline, the history
 * is still saved and the next change catches the profile up. Weigh-ins from
 * Garmin don't count: friends' leaderboards and Claude read this value, and
 * Garmin data goes to neither by itself (issue #966).
 */
export async function syncCurrentBodyweight(database: JimDatabase = db): Promise<void> {
  const settings = await getCachedSettings(database);
  const rows = await database.bodyMeasurements.toArray();
  const series = bodyweightSeries(rows.filter(isOwnMeasurement), settings.units);
  const latest = series[series.length - 1];
  if (!latest) return;
  const value = String(Math.round(latest.value * 10) / 10);
  if (settings.bodyweight != null && Number(settings.bodyweight) === Number(value)) return;
  await patchSettings({ bodyweight: value }, database);
}

export interface WeightImportPreview {
  format: WeightCsvFormat;
  /** New entries only; ones already in Jim are dropped. */
  entries: ImportedWeight[];
  duplicateCount: number;
  skippedRows: number;
  /** Cleaned out of pasted notes: repeat lines for a day, and likely typos. */
  sameDayRows: number;
  outlierRows: number;
  /** Whether any entry has no unit in the file, so the user must pick one. */
  needsUnit: boolean;
  firstDate: Date | null;
  lastDate: Date | null;
}

async function existingKeys(database: JimDatabase): Promise<Set<string>> {
  const rows = await database.bodyMeasurements.toArray();
  return new Set(
    rows
      .filter(isLiveBodyweight)
      .map((row) => weightEntryKey(row.measuredAt, Number(row.value), row.unit)),
  );
}

export async function previewWeightImport(
  text: string,
  database: JimDatabase = db,
): Promise<WeightImportPreview> {
  return previewParsedWeights(parseWeightCsv(text), database);
}

/**
 * Reads an Apple Health export (`export.zip` or `export.xml`) a chunk at a
 * time, so a file of hundreds of MB never sits in memory whole (issue #247).
 */
export async function previewAppleHealthImport(
  file: Blob & { name?: string },
  onProgress?: (fraction: number) => void,
  database: JimDatabase = db,
): Promise<WeightImportPreview> {
  return previewParsedWeights(await readAppleHealthWeights(file, onProgress), database);
}

async function previewParsedWeights(
  parsed: ParsedWeightCsv,
  database: JimDatabase,
): Promise<WeightImportPreview> {
  const existing = await existingKeys(database);
  // Unlabelled rows can't be keyed until the user picks a unit, so check
  // both: a re-import of an unlabelled file still finds its duplicates.
  const isDuplicate = (entry: ImportedWeight) =>
    entry.unit
      ? existing.has(weightEntryKey(entry.measuredAt, entry.value, entry.unit))
      : existing.has(weightEntryKey(entry.measuredAt, entry.value, "kg")) ||
        existing.has(weightEntryKey(entry.measuredAt, entry.value, "lb"));
  const entries = parsed.entries.filter((entry) => !isDuplicate(entry));
  return {
    format: parsed.format,
    entries,
    duplicateCount: parsed.entries.length - entries.length,
    skippedRows: parsed.skippedRows,
    sameDayRows: parsed.sameDayRows,
    outlierRows: parsed.outlierRows,
    needsUnit: entries.some((entry) => entry.unit == null),
    firstDate: entries[0]?.measuredAt ?? null,
    lastDate: entries[entries.length - 1]?.measuredAt ?? null,
  };
}

/** Writes imported weigh-ins in one transaction; returns how many were added. */
export async function commitWeightImport(
  input: { userId: string; entries: readonly ImportedWeight[]; fileUnit: WeightUnit },
  database: JimDatabase = db,
): Promise<number> {
  const deviceId = await getDeviceId(database);
  const existing = await existingKeys(database);
  const now = new Date();
  const rows: BodyMeasurementRow[] = [];
  for (const entry of input.entries) {
    const unit = entry.unit ?? input.fileUnit;
    const key = weightEntryKey(entry.measuredAt, entry.value, unit);
    if (existing.has(key)) continue;
    existing.add(key);
    rows.push({
      id: uuidv7(entry.measuredAt.getTime()),
      userId: input.userId,
      kind: BODYWEIGHT_KIND,
      value: toStoredValue(entry.value),
      unit,
      measuredAt: entry.measuredAt,
      updatedAt: now,
      deviceId,
      deletedAt: null,
      serverSeq: 0,
    });
  }
  if (rows.length === 0) return 0;

  // Outbox ids set the push order; give each its own millisecond so they
  // drain in the order they were made (see commitWorkoutImport).
  const base = Date.now() - rows.length;
  const outbox: OutboxEntry[] = rows.map((entity, i) => ({
    id: uuidv7(base + i),
    table: "bodyMeasurements",
    entity,
  }));
  await database.transaction("rw", database.bodyMeasurements, database.outbox, async () => {
    await database.bodyMeasurements.bulkPut(rows);
    await database.outbox.bulkPut(outbox);
  });
  return rows.length;
}
