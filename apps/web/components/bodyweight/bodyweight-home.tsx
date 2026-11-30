"use client";

import {
  MEASUREMENT_INPUT_CLASS,
  MeasurementHistory,
  RangePicker,
  formatMeasurement,
  formatMeasurementChange,
  localDateInput,
} from "@/components/bodyweight/measurement-log";
import { useUndoable } from "@/components/undo-bar";
import type { BodyMeasurementRow } from "@/lib/db/schema";

import { BodyweightChart } from "@/components/bodyweight/bodyweight-chart";
import { ExerciseActionsMenu } from "@/components/exercise-actions-menu";
import {
  CalendarDays,
  ClipboardPaste,
  File as FileIcon,
  HeartPulse,
  Upload,
} from "@/components/icons/solar";
import { FLOATING_BUTTON, PAGE_BODY, PageHeader } from "@/components/page-header";
import { BodyStatsSection } from "@/components/profile/body-stats-section";
import {
  type WeightImportPreview,
  bodyweightSeries,
  commitWeightImport,
  deleteMeasurement,
  logBodyweight,
  previewAppleHealthImport,
  previewWeightImport,
  restoreMeasurement,
  syncCurrentBodyweight,
} from "@/lib/bodyweight";
import { db } from "@/lib/db/schema";
import { DEFAULT_SETTINGS } from "@/lib/settings";
import { runSyncCycle } from "@/lib/sync/engine";
import { type WeightUnit, WorkoutCsvError, normalizeDecimalInput } from "@jim/core";
import { useLiveQuery } from "dexie-react-hooks";
import { useMemo, useRef, useState } from "react";

const RANGES = [
  { key: "1m", label: "1M", days: 30 },
  { key: "3m", label: "3M", days: 91 },
  { key: "1y", label: "1Y", days: 365 },
  { key: "all", label: "All", days: null },
] as const;

type RangeKey = (typeof RANGES)[number]["key"];

const secondaryButton =
  "flex min-h-11 items-center justify-center gap-2 rounded-lg border border-zinc-300 px-4 py-2 text-sm font-medium disabled:opacity-50 dark:border-zinc-700";

function plural(count: number, word: string): string {
  return `${count.toLocaleString()} ${word}${count === 1 ? "" : "s"}`;
}

/**
 * Profile → Bodyweight (issue #377): log weigh-ins, see the trend, and bring
 * history over from Strong. Reads and writes IndexedDB, so it all works
 * offline; entries sync through the outbox.
 */
export function BodyweightHome({ userId }: { userId: string }) {
  const settings = useLiveQuery(() => db.settings.get("me"), []);
  const units = settings?.units ?? DEFAULT_SETTINGS.units;
  const rows = useLiveQuery(() => db.bodyMeasurements.toArray(), []);
  const series = useMemo(() => bodyweightSeries(rows ?? [], units), [rows, units]);

  const [range, setRange] = useState<RangeKey>("3m");
  const [value, setValue] = useState("");
  const [date, setDate] = useState(() => localDateInput(new Date()));
  const [logError, setLogError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const fileInput = useRef<HTMLInputElement>(null);
  const healthInput = useRef<HTMLInputElement>(null);
  /** How far through an Apple Health export the reader is, 0–1; null when not reading one. */
  const [healthProgress, setHealthProgress] = useState<number | null>(null);
  const [importBusy, setImportBusy] = useState<"reading" | "importing" | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [preview, setPreview] = useState<WeightImportPreview | null>(null);
  const [fileUnit, setFileUnit] = useState<WeightUnit>(units);
  const [imported, setImported] = useState<number | null>(null);
  /** Pasted text, while the paste box is open; null when it's closed. */
  const [pasted, setPasted] = useState<string | null>(null);

  const latest = series[series.length - 1];
  const visible = useMemo(() => {
    const days = RANGES.find((r) => r.key === range)?.days ?? null;
    if (days == null || !latest) return series;
    const from = latest.measuredAt.getTime() - days * 86_400_000;
    return series.filter((point) => point.measuredAt.getTime() >= from);
  }, [series, range, latest]);
  const first = visible[0];
  const history = useMemo(() => [...series].reverse(), [series]);
  const rowById = useMemo(() => new Map((rows ?? []).map((row) => [row.id, row])), [rows]);
  const undoableDelete = useUndoable<BodyMeasurementRow>();

  // − / + step a tenth from what's typed, else from the last weigh-in (#854).
  function nudgeWeight(direction: 1 | -1) {
    const base = Number(
      (value.trim() === "" ? String(latest?.value ?? "") : value).replace(",", "."),
    );
    if (!Number.isFinite(base) || base <= 0) return;
    setValue(String(Math.max(0.1, Math.round((base + direction * 0.1) * 10) / 10)));
  }

  async function handleLog() {
    // Left blank, Log repeats the last weigh-in, the number shown in the box.
    const typed = value.trim() === "" && latest ? String(latest.value) : value;
    const weight = Number(typed.replace(",", "."));
    if (!Number.isFinite(weight) || weight <= 0) {
      setLogError("Enter your weight as a positive number");
      return;
    }
    const [y, m, d] = date.split("-").map(Number);
    if (!y || !m || !d) {
      setLogError("Pick a date");
      return;
    }
    const now = new Date();
    const picked = new Date(y, m - 1, d, 12);
    const measuredAt = localDateInput(now) === date ? now : picked;
    setSaving(true);
    setLogError(null);
    try {
      await logBodyweight({ userId, value: weight, unit: units, measuredAt });
      setValue("");
      setDate(localDateInput(new Date()));
      void runSyncCycle();
      void syncCurrentBodyweight();
    } catch {
      setLogError("Couldn't save that weigh-in. Try again.");
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(id: string) {
    const row = rowById.get(id);
    if (!row) return;
    undoableDelete.offer("Weigh-in deleted", await deleteMeasurement(row));
    void runSyncCycle();
    void syncCurrentBodyweight();
  }

  async function handleUndoDelete() {
    const deleted = undoableDelete.take();
    if (!deleted) return;
    await restoreMeasurement(deleted);
    void runSyncCycle();
    void syncCurrentBodyweight();
  }

  async function readImport(read: () => Promise<WeightImportPreview>) {
    setImportBusy("reading");
    setImportError(null);
    setImported(null);
    try {
      setPreview(await read());
      setFileUnit(units);
      setPasted(null);
    } catch (caught) {
      setImportError(
        caught instanceof WorkoutCsvError ? caught.message : "Couldn't read that. Try again.",
      );
    } finally {
      setImportBusy(null);
      setHealthProgress(null);
    }
  }

  function readHealthExport(file: File) {
    setHealthProgress(0);
    void readImport(() => previewAppleHealthImport(file, setHealthProgress));
  }

  async function handleImport() {
    if (!preview) return;
    setImportBusy("importing");
    setImportError(null);
    try {
      setImported(await commitWeightImport({ userId, entries: preview.entries, fileUnit }));
      setPreview(null);
      void runSyncCycle();
      void syncCurrentBodyweight();
    } catch {
      setImportError("The import failed and nothing was added. Try again.");
    } finally {
      setImportBusy(null);
    }
  }

  return (
    <main className="flex flex-1 flex-col">
      <PageHeader
        title="Bodyweight"
        back={{ href: "/profile", label: "Profile" }}
        actions={
          <ExerciseActionsMenu
            label="Import weigh-ins"
            icon={Upload}
            triggerClassName={FLOATING_BUTTON}
            actions={[
              {
                label: "Strong or CSV",
                icon: FileIcon,
                onSelect: () => {
                  if (importBusy === null) fileInput.current?.click();
                },
              },
              {
                label: "Apple Health",
                icon: HeartPulse,
                onSelect: () => {
                  if (importBusy === null) healthInput.current?.click();
                },
              },
              {
                label: "Paste from notes",
                icon: ClipboardPaste,
                onSelect: () => {
                  if (importBusy !== null || preview) return;
                  setPasted("");
                  setImportError(null);
                  setImported(null);
                },
              },
            ]}
          />
        }
      />
      <div className={PAGE_BODY}>
        {latest && (
          <section className="surface flex flex-col gap-3 rounded-3xl p-4">
            <div className="flex flex-col gap-1">
              <span className="flex items-baseline gap-1.5">
                <span className="text-5xl leading-none font-bold tracking-tight tabular-nums">
                  {formatMeasurement(latest.value)}
                </span>
                <span className="text-xl font-semibold text-zinc-500 dark:text-zinc-500">
                  {units}
                </span>
              </span>
              {first && first !== latest && (
                <span className="text-sm tabular-nums text-zinc-500 dark:text-zinc-400">
                  {formatMeasurementChange(latest.value - first.value)} {units} since{" "}
                  {first.measuredAt.toLocaleDateString(undefined, {
                    month: "short",
                    day: "numeric",
                  })}
                </span>
              )}
            </div>
            <BodyweightChart points={visible} unit={units} />
            <RangePicker ranges={RANGES} value={range} onChange={setRange} />
          </section>
        )}

        <section aria-label="Log a weigh-in" className="flex flex-col gap-2">
          <div className="surface flex items-center gap-2 rounded-3xl p-2.5">
            <label className="relative flex min-h-11 shrink-0 items-center gap-1.5 rounded-full bg-zinc-100 px-3 text-sm font-semibold dark:bg-zinc-800">
              <CalendarDays className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
              {date === localDateInput(new Date())
                ? "Today"
                : new Date(`${date}T12:00`).toLocaleDateString(undefined, {
                    month: "short",
                    day: "numeric",
                  })}
              <input
                type="date"
                aria-label="Date"
                value={date}
                max={localDateInput(new Date())}
                onChange={(event) => setDate(event.target.value)}
                className="absolute inset-0 opacity-0"
              />
            </label>
            <div className="flex min-w-0 flex-1 items-center justify-center gap-1">
              <button
                type="button"
                aria-label="Less weight"
                onClick={() => nudgeWeight(-1)}
                className="press flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-zinc-100 text-xl dark:bg-zinc-800"
              >
                −
              </button>
              <input
                type="text"
                inputMode="decimal"
                aria-label={`Weight (${units})`}
                value={value}
                placeholder={latest ? formatMeasurement(latest.value) : "—"}
                onChange={(event) => setValue(normalizeDecimalInput(event.target.value))}
                onKeyDown={(event) => {
                  if (event.key === "Enter") void handleLog();
                }}
                className="w-full min-w-0 bg-transparent text-center text-2xl font-bold tabular-nums outline-none placeholder:text-zinc-400 dark:placeholder:text-zinc-600"
              />
              <button
                type="button"
                aria-label="More weight"
                onClick={() => nudgeWeight(1)}
                className="press flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-zinc-100 text-xl dark:bg-zinc-800"
              >
                +
              </button>
            </div>
            <button
              type="button"
              onClick={() => void handleLog()}
              disabled={saving || (value.trim() === "" && !latest)}
              className="press min-h-11 shrink-0 rounded-full bg-accent px-5 text-base font-semibold text-accent-foreground disabled:opacity-50"
            >
              Log
            </button>
          </div>
          {logError && (
            <p className="allow-pwa-select px-4 text-xs text-red-600 dark:text-red-500">
              {logError}
            </p>
          )}
        </section>

        <section className="flex flex-col gap-2">
          {/* Always mounted, so the header menu can open them from any state. */}
          <input
            ref={fileInput}
            type="file"
            accept=".csv,.txt,text/csv,text/comma-separated-values,text/plain"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) void readImport(async () => previewWeightImport(await file.text()));
            }}
          />
          <input
            ref={healthInput}
            type="file"
            accept=".zip,.xml,application/zip,application/xml,text/xml"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) readHealthExport(file);
            }}
          />
          {!preview && pasted != null && (
            <div className="flex flex-col gap-2">
              <label className="flex flex-col gap-1 text-xs font-medium">
                One weigh-in per line, date then weight
                <textarea
                  value={pasted}
                  onChange={(event) => setPasted(event.target.value)}
                  rows={6}
                  placeholder={"6/26/26 - 153.1\n6/29/26 149.7"}
                  autoCapitalize="off"
                  autoCorrect="off"
                  spellCheck={false}
                  className={MEASUREMENT_INPUT_CLASS}
                />
              </label>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setPasted(null);
                    setImportError(null);
                  }}
                  disabled={importBusy !== null}
                  className={`${secondaryButton} flex-1`}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => void readImport(() => previewWeightImport(pasted))}
                  disabled={importBusy !== null || pasted.trim() === ""}
                  className="flex min-h-11 flex-1 items-center justify-center rounded-lg bg-accent px-4 py-2 text-sm font-medium text-accent-foreground disabled:opacity-50"
                >
                  {importBusy === "reading" ? "Reading…" : "Preview"}
                </button>
              </div>
            </div>
          )}
          {!preview && pasted == null && importBusy === "reading" && (
            <p className="px-4 text-sm tabular-nums text-zinc-500 dark:text-zinc-400">
              {healthProgress == null
                ? "Reading…"
                : `Reading Health export… ${Math.round(healthProgress * 100)}%`}
            </p>
          )}

          {importError && (
            <p className="allow-pwa-select text-xs text-red-600 dark:text-red-500">{importError}</p>
          )}
          {imported != null && (
            <p className="allow-pwa-select text-xs text-emerald-600 dark:text-emerald-500">
              {imported === 0
                ? "Nothing new to import. Those weigh-ins are already in Jim."
                : `Imported ${plural(imported, "weigh-in")}.`}
            </p>
          )}

          {preview && (
            <div className="flex flex-col gap-3 rounded-lg border border-zinc-300 p-3 dark:border-zinc-700">
              <div className="flex flex-col gap-1 text-sm">
                <p className="font-medium">
                  {preview.format === "strong"
                    ? "Strong measurements"
                    : preview.format === "apple-health"
                      ? "Apple Health"
                      : preview.format === "notes"
                        ? "Pasted weights"
                        : "Weight CSV"}
                </p>
                {preview.entries.length === 0 ? (
                  <p className="text-zinc-600 dark:text-zinc-400">
                    Nothing new. All {plural(preview.duplicateCount, "weigh-in")} in this file are
                    already in Jim.
                  </p>
                ) : (
                  <p className="text-zinc-600 dark:text-zinc-400">
                    {plural(preview.entries.length, "weigh-in")}
                    {preview.firstDate && preview.lastDate && (
                      <>
                        {" "}
                        · {preview.firstDate.toLocaleDateString()} –{" "}
                        {preview.lastDate.toLocaleDateString()}
                      </>
                    )}
                    {preview.duplicateCount > 0 &&
                      `. ${plural(preview.duplicateCount, "weigh-in")} already in Jim will be skipped.`}
                    {preview.skippedRows > 0 &&
                      ` ${plural(preview.skippedRows, preview.format === "notes" ? "line" : preview.format === "apple-health" ? "record" : "row")} couldn't be read and will be skipped.`}
                    {preview.sameDayRows > 0 &&
                      (preview.format === "apple-health"
                        ? ` Days with several weigh-ins keep the last one (${plural(preview.sameDayRows, "extra reading")} left out).`
                        : ` ${plural(preview.sameDayRows, "day")} logged twice; the later line is kept.`)}
                    {preview.outlierRows > 0 &&
                      ` Skipping ${plural(preview.outlierRows, "weight")} far off from the days around, likely a typo.`}
                  </p>
                )}
              </div>

              {preview.entries.length > 0 && preview.needsUnit && (
                <div className="flex flex-col gap-1 text-xs font-medium">
                  Weights in this file are in
                  <div className="flex gap-2">
                    {(["lb", "kg"] as const).map((unit) => (
                      <button
                        key={unit}
                        type="button"
                        aria-pressed={fileUnit === unit}
                        onClick={() => setFileUnit(unit)}
                        className={`flex min-h-11 flex-1 items-center justify-center rounded-lg border px-3 py-2 text-sm font-medium ${
                          fileUnit === unit
                            ? "border-accent bg-accent text-accent-foreground"
                            : "border-zinc-300 bg-white text-zinc-950 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-50"
                        }`}
                      >
                        {unit}
                      </button>
                    ))}
                  </div>
                  {fileUnit !== units && (
                    <span className="font-normal text-zinc-500 dark:text-zinc-500">
                      They'll show in {units}.
                    </span>
                  )}
                </div>
              )}

              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setPreview(null)}
                  disabled={importBusy === "importing"}
                  className={`${secondaryButton} flex-1`}
                >
                  Cancel
                </button>
                {preview.entries.length > 0 && (
                  <button
                    type="button"
                    onClick={() => void handleImport()}
                    disabled={importBusy === "importing"}
                    className="flex min-h-11 flex-1 items-center justify-center rounded-lg bg-accent px-4 py-2 text-sm font-medium text-accent-foreground disabled:opacity-50"
                  >
                    {importBusy === "importing" ? "Importing…" : "Import"}
                  </button>
                )}
              </div>
            </div>
          )}
        </section>

        <MeasurementHistory
          points={history}
          formatValue={(point) => `${formatMeasurement(point.value)} ${units}`}
          deleteLabel={(point) => `Delete the ${point.measuredAt.toLocaleDateString()} weigh-in`}
          onDelete={(id) => void handleDelete(id)}
          undoLabel={undoableDelete.label}
          onUndo={() => void handleUndoDelete()}
        />
        <BodyStatsSection />
      </div>
    </main>
  );
}
