"use client";

import { PostToFriendsButton } from "@/components/friends/post-to-friends-button";
import { Highlight } from "@/components/highlight";
import {
  NewBadge,
  PR_KIND_LABELS,
  PR_SORT_OPTIONS,
  PlateMedal,
  formatPrValue,
  nextTierHint,
  tierBadgeLabel,
} from "@/components/history/pr-badges";
import { PrShareButton } from "@/components/history/pr-share-button";
import { PrSparkline } from "@/components/history/pr-sparkline";
import { predictionDetail } from "@/components/history/predicted-one-rep-max-stat";
import { ChevronDown, Medal, SlidersHorizontal, Sparkles } from "@/components/icons/solar";
import { LoadingText } from "@/components/loading-text";
import { SECTION_LABEL } from "@/components/page-header";
import { PrBadge, WindowPrPlate } from "@/components/workout/pr-badge";
import { bodyweightLookup } from "@/lib/bodyweight";
import { db } from "@/lib/db/schema";
import { recordPostDraft } from "@/lib/friends/post-drafts";
import {
  buildPersonalRecordEntries,
  buildPrGroups,
  filterPrGroups,
  prFilterOptions,
} from "@/lib/history/pr-groups";
import { predictedOneRepMaxByExercise } from "@/lib/history/predicted-by-exercise";
import { recentRecordRows } from "@/lib/history/window-prs";
import { exerciseCardHref } from "@/lib/navigation/exercise-card";
import { useToday } from "@/lib/pwa/use-today";
import { DEFAULT_SETTINGS } from "@/lib/settings";
import { recordSetDetails } from "@/lib/share-card/pr-source";
import { STRENGTH_TIER_LABELS } from "@/lib/strength-standards/labels";
import { strengthProfileFromSettings } from "@/lib/strength-standards/profile";
import {
  type PersonalRecordSortKey,
  type PrKind,
  RECENT_PR_SECTION_DAYS,
  type StrengthStandardTier,
  isRecentPersonalRecord,
  nextTier,
  personalRecordStats,
  recentPersonalRecords,
  windowPrsFromRows,
} from "@jim/core";
import { useLiveQuery } from "dexie-react-hooks";
import Link from "next/link";
import { useMemo, useState } from "react";

/** Cards rendered before "Show more", so hundreds of PRs stay quick to open. */
const PAGE_SIZE = 25;

/** How many rows the "Recent PRs" section lists before deferring to the cards. */
const RECENT_LIMIT = 5;

/** Filled fields on the grouped page (#978): no outline, the iOS search-field fill. */
const FIELD_FILL = "bg-zinc-900/[0.07] text-zinc-950 dark:bg-white/[0.12] dark:text-zinc-50";

const SELECT_CLASS = `flex-1 rounded-control px-3 py-2 text-sm ${FIELD_FILL}`;

/** One count in the PR stats card; the card draws the dividers between them (#978). */
function StatTile({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex flex-col items-center px-1">
      <span className="text-[22px] font-bold tabular-nums tracking-[-0.02em]">{value}</span>
      <span className="text-xs font-medium text-zinc-500 dark:text-zinc-500">{label}</span>
    </div>
  );
}

const SHORT_DATE: Intl.DateTimeFormatOptions = { month: "short", day: "numeric" };

/** Where the profile's Records tab lives, so exercise cards come back to it. */
export const RECORDS_PATH = "/profile?tab=records";

/**
 * Every PR, grouped by exercise. Lives inside Profile → Records (#893), the
 * one in-app place for records; /history/prs redirects there.
 */
export function PrList() {
  const pathname = RECORDS_PATH;
  const rawPersonalRecords = useLiveQuery(() => db.personalRecords.toArray(), []);
  // Only needed to leave out PRs from deleted workouts (issue #200).
  const rawSessions = useLiveQuery(() => db.sessions.toArray(), []);
  const rawSessionExercises = useLiveQuery(() => db.sessionExercises.toArray(), []);
  const rawSets = useLiveQuery(() => db.sets.toArray(), []);
  const exercises = useLiveQuery(() => db.exercises.toArray(), []);
  const settings = useLiveQuery(() => db.settings.get("me"), []) ?? DEFAULT_SETTINGS;

  const strengthProfile = useMemo(() => strengthProfileFromSettings(settings), [settings]);
  const bodyMeasurements = useLiveQuery(() => db.bodyMeasurements.toArray(), []);
  // A past PR's badge uses what the user weighed that day (issue #249).
  const bodyweightAt = useMemo(
    () => bodyweightLookup(bodyMeasurements ?? [], settings.units),
    [bodyMeasurements, settings.units],
  );

  // Every live PR row, not just the current bests: the stat tiles count
  // them and the sparklines trace them.
  const entries = useMemo(
    () =>
      buildPersonalRecordEntries(
        rawPersonalRecords ?? [],
        rawSessions ?? [],
        rawSessionExercises ?? [],
        rawSets ?? [],
        exercises ?? [],
      ),
    [rawPersonalRecords, rawSessions, rawSessionExercises, rawSets, exercises],
  );
  // Captured once per load: "New" means set in the last week as of opening the page.
  const now = useMemo(() => new Date(), []);
  const stats = useMemo(() => personalRecordStats(entries, now), [entries, now]);
  // Next to each lift's e1RM PR, where its 1RM is likely now (issue #713).
  const today = useToday();
  const predictions = useMemo(
    () =>
      predictedOneRepMaxByExercise(
        rawSessions ?? [],
        rawSessionExercises ?? [],
        rawSets ?? [],
        today,
      ),
    [rawSessions, rawSessionExercises, rawSets, today],
  );

  const [query, setQuery] = useState("");
  const [muscle, setMuscle] = useState("");
  const [equipment, setEquipment] = useState("");
  const [sortKey, setSortKey] = useState<PersonalRecordSortKey>("recent");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const activeFilters = [muscle, equipment].filter(Boolean).length;
  const narrowed = query.trim() !== "" || activeFilters > 0;

  const exerciseById = useMemo(
    () => new Map((exercises ?? []).map((exercise) => [exercise.id, exercise])),
    [exercises],
  );

  const byExercise = useMemo(
    () =>
      buildPrGroups({
        entries,
        exercises: exercises ?? [],
        strengthProfile,
        bodyweightAt,
        units: settings.units,
        now,
      }),
    [entries, exercises, strengthProfile, bodyweightAt, settings.units, now],
  );

  // Muscle and equipment choices come only from exercises that have PRs,
  // so no filter option can empty the page on its own.
  const prExercises = useMemo(
    () =>
      byExercise
        .map((group) => exerciseById.get(group.exerciseId))
        .filter((exercise) => exercise !== undefined),
    [byExercise, exerciseById],
  );
  const { muscleOptions, equipmentOptions } = useMemo(
    () => prFilterOptions(prExercises),
    [prExercises],
  );

  const visibleGroups = useMemo(
    () => filterPrGroups(byExercise, prExercises, { query, muscle, equipment, sortKey }),
    [byExercise, prExercises, query, muscle, equipment, sortKey],
  );

  // 30/60/90 day PRs (issue #1038), computed from the same rows.
  const windowPrs = useMemo(
    () =>
      windowPrsFromRows({
        sessions: rawSessions ?? [],
        sessionExercises: rawSessionExercises ?? [],
        sets: rawSets ?? [],
        exercises: exercises ?? [],
        personalRecords: rawPersonalRecords ?? [],
      }),
    [rawSessions, rawSessionExercises, rawSets, exercises, rawPersonalRecords],
  );
  const windowThisMonth = useMemo(() => {
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
    return [...windowPrs.values()].filter((pr) => pr.achievedAt.getTime() >= monthStart).length;
  }, [windowPrs, now]);

  const recent = useMemo(
    () =>
      recentRecordRows(recentPersonalRecords(entries, now), entries, windowPrs, now).slice(
        0,
        RECENT_LIMIT,
      ),
    [entries, windowPrs, now],
  );

  // Any change to what's listed starts the paging over.
  function resetting<T>(set: (value: T) => void) {
    return (value: T) => {
      set(value);
      setVisibleCount(PAGE_SIZE);
    };
  }

  function toggleExpanded(exerciseId: string) {
    setExpanded((previous) => {
      const next = new Set(previous);
      if (next.has(exerciseId)) next.delete(exerciseId);
      else next.add(exerciseId);
      return next;
    });
  }

  if (
    rawPersonalRecords === undefined ||
    rawSessions === undefined ||
    rawSessionExercises === undefined ||
    rawSets === undefined ||
    exercises === undefined
  ) {
    return (
      <div className="flex flex-1 items-center justify-center py-8">
        <LoadingText />
      </div>
    );
  }

  return (
    <section aria-label="Personal records" className="flex flex-col gap-5">
      {byExercise.length > 0 && (
        <div className="surface allow-pwa-select grid grid-cols-3 divide-x divide-zinc-900/10 py-3 dark:divide-white/10">
          <StatTile label="Current PRs" value={stats.current} />
          <StatTile label="This month" value={stats.thisMonth + windowThisMonth} />
          <StatTile label="Last 7 days" value={stats.recent} />
        </div>
      )}

      {byExercise.length > 0 && (
        <div className="flex gap-2">
          <input
            type="search"
            inputMode="search"
            placeholder="Search your PRs"
            aria-label="Search exercises with PRs"
            value={query}
            onChange={(event) => resetting(setQuery)(event.target.value)}
            className={`min-h-11 min-w-0 flex-1 rounded-control px-4 text-base placeholder:text-zinc-500 ${FIELD_FILL}`}
          />
          <button
            type="button"
            onClick={() => setFiltersOpen((open) => !open)}
            aria-expanded={filtersOpen}
            aria-label={activeFilters > 0 ? `Filters, ${activeFilters} on` : "Filters"}
            className={`relative flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-control ${
              filtersOpen || activeFilters > 0 ? "bg-accent text-accent-foreground" : FIELD_FILL
            }`}
          >
            <SlidersHorizontal className="h-5 w-5" strokeWidth={1.75} aria-hidden="true" />
            {activeFilters > 0 && (
              <span className="absolute -top-1.5 -right-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-accent px-1 text-xs font-semibold text-accent-foreground">
                {activeFilters}
              </span>
            )}
          </button>
        </div>
      )}

      {filtersOpen && byExercise.length > 0 && (
        <div className="flex flex-col gap-3">
          <div className="flex gap-2">
            <select
              value={muscle}
              onChange={(event) => resetting(setMuscle)(event.target.value)}
              aria-label="Muscle"
              className={SELECT_CLASS}
            >
              <option value="">All muscles</option>
              {muscleOptions.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
            <select
              value={equipment}
              onChange={(event) => resetting(setEquipment)(event.target.value)}
              aria-label="Equipment"
              className={SELECT_CLASS}
            >
              <option value="">All equipment</option>
              {equipmentOptions.map((eq) => (
                <option key={eq} value={eq}>
                  {eq}
                </option>
              ))}
            </select>
          </div>
          <label className="flex items-center gap-2 text-sm text-zinc-500 dark:text-zinc-500">
            Sort by
            <select
              value={sortKey}
              onChange={(event) =>
                resetting(setSortKey)(event.target.value as PersonalRecordSortKey)
              }
              className={SELECT_CLASS}
            >
              {PR_SORT_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}

      {!narrowed && recent.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className={`flex items-baseline justify-between px-1 ${SECTION_LABEL}`}>
            Recent PRs
            <span className="normal-case tracking-normal font-medium">
              Last {RECENT_PR_SECTION_DAYS} days
            </span>
          </h2>
          <ul className="surface allow-pwa-select flex flex-col divide-y divide-zinc-900/10 px-4 py-1 dark:divide-white/10">
            {recent.map((record) => (
              <li key={record.id} className="flex min-h-14 items-center justify-between gap-2 py-2">
                <span className="flex min-w-0 flex-col">
                  <Link
                    href={exerciseCardHref(record.exerciseId, pathname)}
                    className="truncate text-base font-semibold underline-offset-4 hover:underline"
                  >
                    {exerciseById.get(record.exerciseId)?.name ?? "Unknown exercise"}
                  </Link>
                  <span className="flex items-center gap-1.5 text-[13px] text-zinc-500 dark:text-zinc-500">
                    {record.windowDays ? (
                      <WindowPrPlate days={record.windowDays} size="md" />
                    ) : (
                      <PrBadge size="md" />
                    )}
                    {PR_KIND_LABELS[record.kind]}
                  </span>
                </span>
                <span className="flex shrink-0 flex-col items-end">
                  <span className="text-[17px] font-bold tabular-nums tracking-[-0.01em]">
                    {formatPrValue(record.windowDays ? Math.round(record.value) : record.value)}
                  </span>
                  <span className="text-xs text-zinc-500 tabular-nums dark:text-zinc-500">
                    {record.allTimeBest != null
                      ? `All-time ${formatPrValue(Math.round(record.allTimeBest))}`
                      : record.achievedAt.toLocaleDateString(undefined, SHORT_DATE)}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {byExercise.length === 0 ? (
        <div className="flex flex-col items-center gap-3 py-8 text-center">
          <p className="text-sm text-zinc-500 dark:text-zinc-500">
            No PRs yet. Log a set to get started.
          </p>
          {/* Somewhere to go from an empty list (#686). */}
          <Link
            href="/workout"
            data-ripple
            className="flex min-h-11 items-center rounded-lg bg-accent px-4 text-sm font-medium text-accent-foreground"
          >
            Start a workout
          </Link>
        </div>
      ) : visibleGroups.length === 0 ? (
        <p className="py-8 text-center text-sm text-zinc-500 dark:text-zinc-500">
          No exercises with PRs match.
        </p>
      ) : (
        <section className="flex flex-col gap-3">
          {!narrowed && (
            <h2 className={`flex items-baseline justify-between px-1 ${SECTION_LABEL}`}>
              All exercises
              <span className="normal-case tracking-normal font-medium">{byExercise.length}</span>
            </h2>
          )}
          {visibleGroups.slice(0, visibleCount).map((group, index) => {
            const isExpanded = expanded.has(group.exerciseId);
            const prediction = predictions.get(group.exerciseId);
            const detailsId = `pr-details-${group.exerciseId}`;
            return (
              <section
                key={group.exerciseId}
                className={`surface card-rise flex flex-col gap-1 px-4 py-3 ${
                  group.hasRecent ? "shadow-[0_0_0_2px_rgba(251,191,36,0.55)]" : ""
                }`}
                style={{ animationDelay: `${Math.min(index, 8) * 30}ms` }}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                    <Link
                      href={exerciseCardHref(group.exerciseId, pathname)}
                      className="text-base font-semibold underline-offset-4 hover:underline"
                    >
                      <Highlight text={group.name} query={query} />
                    </Link>
                    {group.plates > 0 && <PlateMedal plates={group.plates} />}
                    {group.standard && (
                      <span
                        className={
                          group.standard.tier
                            ? "rounded-full bg-accent px-2 py-0.5 text-xs font-medium text-accent-foreground"
                            : "rounded-full bg-zinc-200 px-2 py-0.5 text-xs font-medium text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400"
                        }
                      >
                        {tierBadgeLabel(group.standard.tier)}
                      </span>
                    )}
                  </div>
                  <PrSparkline points={group.progression} />
                </div>
                <button
                  type="button"
                  onClick={() => toggleExpanded(group.exerciseId)}
                  aria-expanded={isExpanded}
                  aria-controls={detailsId}
                  className="allow-pwa-select flex min-h-11 items-center justify-between gap-2 text-left text-sm"
                >
                  <span className="flex items-center gap-1.5">
                    {PR_KIND_LABELS[group.headlineRecord.kind]}
                    {isRecentPersonalRecord(group.headlineRecord, now) && <NewBadge />}
                  </span>
                  <span className="flex items-center gap-2">
                    <span className="font-semibold tabular-nums">
                      {formatPrValue(group.headlineRecord.value)}
                    </span>
                    {group.records.length > 1 && (
                      <span className="text-xs text-zinc-500 dark:text-zinc-500">
                        +{group.records.length - 1}
                      </span>
                    )}
                    <ChevronDown
                      className={`h-4 w-4 text-zinc-500 transition-transform ${isExpanded ? "rotate-180" : ""}`}
                      strokeWidth={1.75}
                      aria-hidden="true"
                    />
                    <span className="sr-only">
                      {isExpanded ? "Hide all records" : "Show all records"}
                    </span>
                  </span>
                </button>
                {prediction && (
                  <p className="-mt-1 flex min-w-0 items-baseline justify-between gap-2 text-xs text-zinc-500 dark:text-zinc-500">
                    <span className="truncate">
                      Predicted 1RM · {predictionDetail(prediction, settings.units)}
                    </span>
                    <span className="shrink-0 font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                      {Math.round(prediction.value).toLocaleString()}
                    </span>
                  </p>
                )}
                {isExpanded && (
                  <div id={detailsId} className="flex flex-col gap-1">
                    {group.standard && (
                      <p className="allow-pwa-select text-xs text-zinc-500 dark:text-zinc-500">
                        {group.standard.tier
                          ? nextTierHint(group.standard)
                          : `Beginner standard: ${group.standard.thresholds.beginner}`}
                      </p>
                    )}
                    <ul className="allow-pwa-select flex flex-col divide-y divide-zinc-200 text-sm dark:divide-zinc-800">
                      {group.records.map((record) => (
                        <li
                          key={record.id}
                          className="flex items-center justify-between gap-2 py-2"
                        >
                          <span className="flex items-center gap-1.5">
                            {PR_KIND_LABELS[record.kind]}
                            {isRecentPersonalRecord(record, now) && <NewBadge />}
                          </span>
                          <span className="flex items-center gap-1">
                            <span className="flex flex-col items-end">
                              <span className="font-medium">{formatPrValue(record.value)}</span>
                              <span className="text-xs text-zinc-500 dark:text-zinc-500">
                                {record.achievedAt.toLocaleDateString()}
                              </span>
                            </span>
                            <PrShareButton
                              exerciseName={group.name}
                              record={record}
                              oneRepMax={group.records.find((r) => r.kind === "1rm")?.value ?? null}
                              standard={group.standard}
                              units={settings.units}
                              details={recordSetDetails(
                                record.id,
                                rawPersonalRecords,
                                rawSets,
                                rawSessionExercises,
                              )}
                              label={PR_KIND_LABELS[record.kind]}
                            />
                          </span>
                        </li>
                      ))}
                    </ul>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Link
                        href={exerciseCardHref(group.exerciseId, pathname)}
                        className="py-1 text-sm font-medium text-zinc-600 underline-offset-4 hover:underline dark:text-zinc-400"
                      >
                        View 1RM chart and history
                      </Link>
                      <PostToFriendsButton
                        draft={recordPostDraft(group.name, group.headlineRecord, settings.units)}
                        className="min-h-11 rounded-lg px-2 text-sm font-medium text-zinc-600 dark:text-zinc-400"
                      />
                    </div>
                  </div>
                )}
              </section>
            );
          })}
          {visibleGroups.length > visibleCount && (
            <button
              type="button"
              onClick={() => setVisibleCount((count) => count + PAGE_SIZE)}
              className="min-h-11 rounded-lg border border-zinc-300 text-sm font-medium dark:border-zinc-700"
            >
              Show more ({visibleGroups.length - visibleCount} left)
            </button>
          )}
        </section>
      )}
    </section>
  );
}
