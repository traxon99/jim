import {
  BODYWEIGHT_TREND_DAYS,
  GARMIN_DEVICE_ID,
  MEASUREMENT_KINDS,
  type MeasurementKind,
  type MeasurementUnit,
  bodyweightRange,
  convertMeasurement,
  displayUnitFor,
  garminSource,
  isMeasurementKind,
} from "@jim/core";
import { bodyMeasurements, getGarminConnection, users } from "@jim/db";
import { and, asc, eq, gte, inArray, isNull, lte, ne } from "drizzle-orm";
import type { UserContext } from "../context.js";
import { withUser } from "../context.js";

export interface GetBodyMeasurementsInput {
  kinds?: MeasurementKind[];
  from?: string;
  to?: string;
}

export interface MeasurementEntry {
  id: string;
  value: number;
  measuredAt: string;
  /** "Garmin" for a Garmin scale's weigh-in (issue #966). */
  source?: string;
}

export interface MeasurementSeries {
  kind: MeasurementKind;
  unit: MeasurementUnit;
  latest: MeasurementEntry | null;
  /** Latest minus the first entry in range; null with fewer than two. */
  change: number | null;
  entries: MeasurementEntry[];
  /**
   * Bodyweight only (issue #825): the likely weight at the latest weigh-in,
   * its 7-day average give or take scale error and water swing, as the
   * phone's shaded band shows it. Null for other kinds and with no entries.
   */
  likely: { average: number; low: number; high: number } | null;
}

const round1 = (value: number) => Math.round(value * 10) / 10;

/**
 * Read-only (issue #249): bodyweight, body fat and circumferences over
 * time, each kind converted to the unit the phone shows it in (the user's
 * lb/kg, inches or centimetres to match, percent for body fat). Weigh-ins from
 * a Garmin scale are left out until the user shares Garmin data (issue #966).
 */
export async function getBodyMeasurements(
  context: UserContext,
  input: GetBodyMeasurementsInput,
): Promise<{ units: "lb" | "kg"; measurements: MeasurementSeries[] }> {
  const connection = await getGarminConnection(context.db, context.userId);
  return withUser(context, async (tx) => {
    const [user] = await tx.select().from(users).where(eq(users.id, context.userId));
    const units = user?.units ?? "lb";

    const conditions = [isNull(bodyMeasurements.deletedAt)];
    if (!connection?.claudeConsentAt) {
      conditions.push(ne(bodyMeasurements.deviceId, GARMIN_DEVICE_ID));
    }
    if (input.kinds?.length) conditions.push(inArray(bodyMeasurements.kind, input.kinds));
    if (input.from) conditions.push(gte(bodyMeasurements.measuredAt, new Date(input.from)));
    if (input.to) conditions.push(lte(bodyMeasurements.measuredAt, new Date(input.to)));

    const rows = await tx
      .select()
      .from(bodyMeasurements)
      .where(and(...conditions))
      .orderBy(asc(bodyMeasurements.measuredAt));

    const byKind = new Map<MeasurementKind, MeasurementSeries>();
    for (const row of rows) {
      if (!isMeasurementKind(row.kind)) continue;
      const unit = displayUnitFor(row.kind, units);
      const value = convertMeasurement(Number(row.value), row.unit, unit);
      if (value == null || !Number.isFinite(value)) continue;
      let series = byKind.get(row.kind);
      if (!series) {
        series = { kind: row.kind, unit, latest: null, change: null, entries: [], likely: null };
        byKind.set(row.kind, series);
      }
      series.entries.push({
        id: row.id,
        value,
        measuredAt: row.measuredAt.toISOString(),
        ...(row.deviceId === GARMIN_DEVICE_ID ? { source: garminSource(null) } : {}),
      });
    }

    const measurements = MEASUREMENT_KINDS.flatMap((kind) => {
      const series = byKind.get(kind);
      if (!series) return [];
      const first = series.entries[0];
      const last = series.entries[series.entries.length - 1];
      series.latest = last ?? null;
      series.change =
        first && last && series.entries.length > 1
          ? Math.round((last.value - first.value) * 100) / 100
          : null;
      if (kind === "bodyweight" && last) {
        const points = series.entries.map((entry) => ({
          measuredAt: new Date(entry.measuredAt),
          value: entry.value,
        }));
        const band = bodyweightRange(points, BODYWEIGHT_TREND_DAYS, units).at(-1);
        if (band) {
          series.likely = {
            average: round1(band.mid),
            low: round1(band.low),
            high: round1(band.high),
          };
        }
      }
      return [series];
    });
    return { units, measurements };
  });
}
