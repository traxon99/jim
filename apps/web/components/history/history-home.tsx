"use client";

import { CardioSportTile } from "@/components/cardio/cardio-sport";
import { GarminActivityCard } from "@/components/garmin/garmin-activity-card";
import {
  BarChart3,
  ChevronRight,
  Dumbbell,
  Hourglass,
  Search,
  Trophy,
} from "@/components/icons/solar";
import { FLOATING_BUTTON, PAGE_BODY, PageHeader, SECTION_LABEL } from "@/components/page-header";
import { RoutineIconTile } from "@/components/routines/routine-icon";
import { SickDayToggle } from "@/components/sick-days/sick-day-controls";
import { HistorySkeleton, useSkeletonReveal } from "@/components/skeleton";
import { db } from "@/lib/db/schema";
import type { GarminActivityItem } from "@/lib/garmin/client-api";
import { useGarminActivities } from "@/lib/garmin/use-garmin";
import { buildSessionCardio } from "@/lib/history/session-cardio";
import { buildSessionHighlights, formatHighlightSet } from "@/lib/history/session-highlights";
import { useSessionList } from "@/lib/history/use-session-list";
import { useWeekSeals } from "@/lib/history/use-week-seals";
import { groupSessionsByWeek, summarizeWeek } from "@/lib/history/week-sections";
import { formatCompact, formatMinutes } from "@/lib/home/stats";
import { useToday } from "@/lib/pwa/use-today";
import { DEFAULT_SETTINGS } from "@/lib/settings";
import { useSickDays } from "@/lib/sick-days/use-sick-days";
import {
  type CardioKind,
  GARMIN_KIND_LABELS,
  buildTrainingCalendar,
  dateKey,
  distanceUnitFor,
  isGarminCardioKind,
  matchWorkout,
  startOfMonth,
} from "@jim/core";
import { useLiveQuery } from "dexie-react-hooks";
import Link from "next/link";
import { useMemo, useState } from "react";
import { TrainingCalendarMonth } from "./training-calendar-month";

const DAY_FORMAT = new Intl.DateTimeFormat(undefined, {
  weekday: "long",
  month: "long",
  day: "numeric",
});

const CARD_DATE_FORMAT = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  month: "short",
  day: "numeric",
});

const CARD_TIME_FORMAT = new Intl.DateTimeFormat(undefined, {
  hour: "numeric",
  minute: "2-digit",
});

/** Recent workouts shown at a time; "Show more" adds this many again. */
const PAGE_SIZE = 20;
/**
 * Exercises listed on a card before "+N more". High enough that a normal
 * session shows every exercise (#787); only very long ones fold.
 */
const CARD_EXERCISES = 8;

type HistoryEntry = NonNullable<ReturnType<typeof useSessionList>>["entries"][number];
/** A workout, or a Garmin activity that isn't part of one (issue #966). */
type HistoryItem = HistoryEntry & { garmin?: GarminActivityItem };

/** A Garmin activity in the shape the weeks are grouped by; it adds nothing to their totals. */
function garminItem(activity: GarminActivityItem): HistoryItem {
  return {
    id: activity.id,
    name: GARMIN_KIND_LABELS[activity.kind],
    startedAt: activity.startedAt,
    endedAt: new Date(activity.startedAt.getTime() + activity.durationSeconds * 1000),
    totalVolume: 0,
    prCount: 0,
    setCount: 0,
    garmin: activity,
  };
}

/** "4 workouts · 3h 52m · 48.1k lb · 2 PRs" beside a week's heading (#783, #787). */
function weekSummaryLine(
  summary: { workouts: number; minutes: number; volume: number; prs: number },
  units: "lb" | "kg",
  /** In mi or km, from the week's cardio (issue #1040). */
  distance: number,
): string {
  return [
    `${summary.workouts} workout${summary.workouts === 1 ? "" : "s"}`,
    // Time gives way to the distance, so the line still ends on the PRs.
    summary.minutes > 0 && distance === 0 ? formatMinutes(summary.minutes) : null,
    summary.volume > 0 || distance === 0
      ? `${formatCompact(Math.round(summary.volume))} ${units}`
      : null,
    distance > 0 ? `${distance.toFixed(1)} ${distanceUnitFor(units)}` : null,
    summary.prs > 0 ? `${summary.prs} PR${summary.prs === 1 ? "" : "s"}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

export function HistoryHome({ userId }: { userId: string }) {
  const settings = useLiveQuery(() => db.settings.get("me"), []) ?? DEFAULT_SETTINGS;
  const [visibleMonth, setVisibleMonth] = useState(() => startOfMonth(new Date()));
  // Issue #328: History opens on recent workouts; tapping a day narrows the
  // list to that day rather than being the only way in.
  const [selectedDate, setSelectedDate] = useState<Date | null>(null);
  const [shown, setShown] = useState(PAGE_SIZE);
  // The calendar is always on top (#950); search opens from the header and
  // the stats live on Insights (#783).
  // "This week" moves on when iOS resumes the app in a new week (#523).
  const today = useToday();
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");

  const list = useSessionList();
  const sickDays = useSickDays();
  const rawSessions = list?.sessions;
  const rawSessionExercises = list?.sessionExercises;
  const rawExercises = list?.exercises;
  const rawSets = list?.sets;
  const rawRoutines = useLiveQuery(() => db.routines.toArray(), []);
  const entries = useMemo(() => list?.entries ?? [], [list]);

  // Session id → the routine it was started from, so the list can show that
  // routine's icon next to the session name (issue #154).
  const routineBySessionId = useMemo(() => {
    const routinesById = new Map((rawRoutines ?? []).map((routine) => [routine.id, routine]));
    const map = new Map<string, NonNullable<typeof rawRoutines>[number]>();
    for (const session of rawSessions ?? []) {
      const routine = session.routineId ? routinesById.get(session.routineId) : undefined;
      if (routine) map.set(session.id, routine);
    }
    return map;
  }, [rawSessions, rawRoutines]);

  const distanceUnit = distanceUnitFor(settings.units);
  const cardioBySession = useMemo(
    () =>
      list
        ? buildSessionCardio(
            list.sessions,
            list.sessionExercises,
            list.exercises,
            list.sets,
            distanceUnit,
          )
        : new Map<string, never>(),
    [list, distanceUnit],
  );

  const calendarDays = useMemo(() => buildTrainingCalendar(entries), [entries]);
  const prDays = useMemo(
    () =>
      new Set(
        entries
          .filter((entry) => entry.prCount > 0 || (cardioBySession.get(entry.id)?.records ?? 0) > 0)
          .map((entry) => dateKey(entry.startedAt)),
      ),
    [entries, cardioBySession],
  );
  // Garmin's cardio, and lifting nobody logged here (issue #966). One that
  // overlaps a workout is that workout, even before the two are tied together.
  const garminActivities = useGarminActivities();
  const garminItems = useMemo(() => {
    const finished = entries.flatMap((entry) =>
      entry.endedAt ? [{ startedAt: entry.startedAt, endedAt: entry.endedAt }] : [],
    );
    return garminActivities
      .filter(
        (activity) =>
          activity.sessionId === null &&
          activity.kind !== "gym" &&
          !(activity.kind === "strength" && matchWorkout(activity, finished)),
      )
      .map(garminItem);
  }, [garminActivities, entries]);
  // Each day's cardio, logged here or from Garmin, in the sport most of it was.
  const cardioDays = useMemo(() => {
    const longest = new Map<string, { kind: CardioKind; seconds: number }>();
    const add = (date: Date, kind: CardioKind, seconds: number) => {
      const key = dateKey(date);
      if (seconds > (longest.get(key)?.seconds ?? -1)) longest.set(key, { kind, seconds });
    };
    for (const entry of entries) {
      const cardio = cardioBySession.get(entry.id);
      if (cardio) add(entry.startedAt, cardio.summary.kind, cardio.summary.seconds);
    }
    for (const { garmin } of garminItems) {
      if (!garmin || garmin.kind === "strength") continue;
      const kind = isGarminCardioKind(garmin.kind) ? garmin.kind : "other";
      add(garmin.startedAt, kind, garmin.durationSeconds);
    }
    return new Map([...longest].map(([key, { kind }]) => [key, kind]));
  }, [entries, cardioBySession, garminItems]);
  const workoutDates = useMemo(
    () => (list ? entries.map((entry) => entry.startedAt) : undefined),
    [list, entries],
  );
  const weekSeals = useWeekSeals(workoutDates, sickDays, settings.weekStart, today);

  const highlightsBySession = useMemo(
    () =>
      buildSessionHighlights(
        rawSessionExercises ?? [],
        rawExercises ?? [],
        rawSets ?? [],
        distanceUnit,
      ),
    [rawSessionExercises, rawExercises, rawSets, distanceUnit],
  );

  const listedSessions = useMemo<HistoryItem[]>(() => {
    const key = selectedDate ? dateKey(selectedDate) : null;
    return [...entries, ...garminItems]
      .filter((session) => key === null || dateKey(session.startedAt) === key)
      .sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime());
  }, [entries, garminItems, selectedDate]);
  const needle = searchOpen ? query.trim().toLowerCase() : "";
  const searchResults = useMemo(() => {
    if (!needle) return [];
    return listedSessions.filter(
      (session) =>
        (session.name ?? "").toLowerCase().includes(needle) ||
        (highlightsBySession.get(session.id) ?? []).some((highlight) =>
          highlight.exerciseName.toLowerCase().includes(needle),
        ),
    );
  }, [needle, listedSessions, highlightsBySession]);
  const visibleSessions = selectedDate
    ? listedSessions
    : needle
      ? searchResults
      : listedSessions.slice(0, shown);

  // Weeks over the shown page; each summary counts the whole week.
  const weeks = useMemo(() => {
    const all = groupSessionsByWeek(listedSessions, settings.weekStart, today);
    const totals = new Map(
      all.map((week) => [
        week.start.getTime(),
        {
          ...summarizeWeek(week.sessions.filter((item) => !item.garmin)),
          distance: week.sessions.reduce(
            (sum, item) => sum + (cardioBySession.get(item.id)?.summary.distance ?? 0),
            0,
          ),
        },
      ]),
    );
    return groupSessionsByWeek(visibleSessions, settings.weekStart, today).map((week) => ({
      ...week,
      summary: totals.get(week.start.getTime()) ?? {
        ...summarizeWeek(week.sessions),
        distance: 0,
      },
    }));
  }, [listedSessions, visibleSessions, settings.weekStart, today, cardioBySession]);

  const loading = list === undefined;
  const reveal = useSkeletonReveal(loading);

  const renderCard = (session: HistoryItem) => {
    if (session.garmin) {
      return (
        <li key={session.id}>
          <GarminActivityCard activity={session.garmin} unit={distanceUnit} userId={userId} />
        </li>
      );
    }
    const routine = routineBySessionId.get(session.id);
    const highlights = highlightsBySession.get(session.id) ?? [];
    // Nothing but cardio (issue #1040): its sport and how far lead, never "0 lb".
    const sessionCardio = cardioBySession.get(session.id);
    const cardio = sessionCardio?.only ? sessionCardio.summary : null;
    const prCount = session.prCount + (sessionCardio?.records ?? 0);
    const minutes = session.endedAt
      ? (session.endedAt.getTime() - session.startedAt.getTime()) / 60_000
      : null;
    return (
      <li key={session.id}>
        <Link
          href={`/history/${session.id}`}
          data-ripple
          className="surface press flex flex-col px-3.5 pt-3 pb-2"
        >
          <div className="flex items-center gap-3">
            {routine?.oneOff ? (
              // A one-off workout (issue #798): a dashed tile, like its Lift card.
              <span
                aria-hidden="true"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-control border-[1.5px] border-dashed border-zinc-900/35 text-zinc-500 dark:border-white/35 dark:text-zinc-400"
              >
                <Dumbbell className="h-4 w-4" strokeWidth={2} />
              </span>
            ) : routine ? (
              <RoutineIconTile shape={routine.iconShape} color={routine.iconColor} />
            ) : cardio ? (
              <CardioSportTile kind={cardio.kind} />
            ) : (
              <span
                aria-hidden="true"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-control bg-zinc-900/[0.06] text-zinc-500 dark:bg-white/10"
              >
                <Dumbbell className="h-4 w-4" strokeWidth={2} />
              </span>
            )}
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="flex min-w-0 items-center gap-2">
                <span className="truncate text-[17px] leading-tight font-semibold tracking-[-0.018em]">
                  {session.name}
                </span>
                {routine?.oneOff && (
                  <>
                    <Hourglass
                      className="h-[15px] w-[15px] shrink-0 text-zinc-500 dark:text-zinc-400"
                      strokeWidth={2.1}
                      aria-hidden="true"
                    />
                    <span className="sr-only">One-off workout</span>
                  </>
                )}
                {prCount > 0 && (
                  <span className="flex h-[22px] shrink-0 items-center gap-1 rounded-full bg-amber-100 px-2 text-xs font-bold text-amber-800 dark:bg-amber-400/20 dark:text-amber-300">
                    <Trophy className="h-3 w-3" strokeWidth={2.4} aria-hidden="true" />
                    {prCount} PR{prCount > 1 ? "s" : ""}
                  </span>
                )}
              </span>
              <span className="truncate text-[13.5px] tabular-nums text-zinc-500 dark:text-zinc-400">
                {CARD_DATE_FORMAT.format(session.startedAt)}
                {cardio
                  ? ` · ${CARD_TIME_FORMAT.format(session.startedAt)}`
                  : `${minutes !== null ? ` · ${formatMinutes(minutes)}` : ""} · ${Math.round(session.totalVolume).toLocaleString()} ${settings.units}`}
              </span>
            </span>
            <ChevronRight
              className="h-4 w-4 shrink-0 text-zinc-400"
              strokeWidth={2.25}
              aria-hidden="true"
            />
          </div>
          {cardio && (
            <dl className="mt-2.5 ml-11 flex flex-wrap gap-x-5 gap-y-1">
              {[cardio.hero, ...cardio.stats].map((stat) => (
                <div key={stat.label} className="flex flex-col-reverse">
                  <dt className="text-[13px] text-zinc-500 dark:text-zinc-400">
                    {stat.label.replace("Avg speed", "Speed").replace("Avg pace", "Pace")}
                  </dt>
                  <dd className="text-xl leading-tight font-bold tracking-[-0.02em] tabular-nums">
                    {stat.value}
                    {stat.unit && (
                      <span className="ml-0.5 text-[13px] font-semibold tracking-normal text-zinc-500 dark:text-zinc-400">
                        {stat.unit}
                      </span>
                    )}
                  </dd>
                </div>
              ))}
            </dl>
          )}
          {/* A lone run has said it all above; its exercise is its name. */}
          {highlights.length > (cardio ? 1 : 0) && (
            // Every exercise with its best set, in compact rows (#787).
            <ul className="mt-2.5 ml-11 flex flex-col border-t border-zinc-900/10 pt-1 text-[14.5px] dark:border-white/10">
              {highlights.slice(0, CARD_EXERCISES).map((highlight, index) => (
                <li
                  // biome-ignore lint/suspicious/noArrayIndexKey: an exercise can repeat in a workout
                  key={index}
                  className="flex min-h-6 items-center justify-between gap-3"
                >
                  <span className="min-w-0 truncate">{highlight.exerciseName}</span>
                  <span className="shrink-0 font-semibold tabular-nums">
                    {formatHighlightSet(highlight)}
                  </span>
                </li>
              ))}
              {highlights.length > CARD_EXERCISES && (
                <li className="flex min-h-6 items-center text-sm text-zinc-500 dark:text-zinc-400">
                  {highlights.length - CARD_EXERCISES} more exercise
                  {highlights.length - CARD_EXERCISES === 1 ? "" : "s"}
                </li>
              )}
            </ul>
          )}
        </Link>
      </li>
    );
  };

  if (loading) return <HistorySkeleton />;

  return (
    <main className="flex flex-1 flex-col">
      <PageHeader
        title="History"
        actions={
          <>
            <Link
              href="/history/insights"
              aria-label="Insights"
              data-ripple
              className={FLOATING_BUTTON}
            >
              <BarChart3 className="h-6 w-6" strokeWidth={1.75} aria-hidden="true" />
            </Link>
            <button
              type="button"
              aria-label="Search workouts"
              aria-pressed={searchOpen}
              data-ripple
              onClick={() => {
                setSearchOpen((open) => !open);
                setQuery("");
              }}
              className={FLOATING_BUTTON}
            >
              <Search className="h-6 w-6" strokeWidth={1.75} aria-hidden="true" />
            </button>
          </>
        }
      />
      <div className={`${PAGE_BODY} ${reveal}`}>
        {searchOpen && (
          <label className="flex min-w-0 items-center gap-2 rounded-xl bg-zinc-900/[0.07] px-3 dark:bg-white/[0.12]">
            <Search
              className="h-4 w-4 shrink-0 text-zinc-500"
              strokeWidth={1.75}
              aria-hidden="true"
            />
            <span className="sr-only">Search workouts</span>
            <input
              type="search"
              inputMode="search"
              placeholder="Routine or exercise"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              className="min-w-0 flex-1 bg-transparent py-3 text-base text-zinc-950 outline-none dark:text-zinc-50"
            />
          </label>
        )}
        <section aria-label="Calendar">
          <TrainingCalendarMonth
            month={visibleMonth}
            weekStart={settings.weekStart}
            days={calendarDays}
            sickDays={sickDays}
            prDays={prDays}
            cardioDays={cardioDays}
            seals={weekSeals?.seals}
            streak={weekSeals?.streak}
            today={today}
            selectedDate={selectedDate}
            onSelectDate={(date) => {
              // Tapping the selected day again goes back to all workouts.
              const same = selectedDate !== null && dateKey(selectedDate) === dateKey(date);
              setSelectedDate(same ? null : date);
              setVisibleMonth(startOfMonth(date));
            }}
            onPrevMonth={() =>
              setVisibleMonth((month) => new Date(month.getFullYear(), month.getMonth() - 1, 1))
            }
            onNextMonth={() =>
              setVisibleMonth((month) => new Date(month.getFullYear(), month.getMonth() + 1, 1))
            }
          />
        </section>

        <section className="flex flex-col gap-2">
          {(selectedDate || needle) && (
            <div className="flex min-h-11 items-center justify-between gap-2">
              <h2 className={`${SECTION_LABEL} px-1`}>
                {selectedDate
                  ? DAY_FORMAT.format(selectedDate)
                  : `${searchResults.length} workout${searchResults.length === 1 ? "" : "s"}`}
              </h2>
              {selectedDate && (
                <button
                  type="button"
                  onClick={() => setSelectedDate(null)}
                  className="min-h-11 px-2 text-sm font-medium underline underline-offset-4"
                >
                  Show all
                </button>
              )}
            </div>
          )}
          {/* Any past day can be marked sick (issue #779). */}
          {selectedDate && <SickDayToggle userId={userId} day={dateKey(selectedDate)} />}
          {visibleSessions.length === 0 ? (
            <div className="flex flex-col items-center gap-3 py-8 text-center">
              <p className="text-sm text-zinc-500 dark:text-zinc-500">
                {entries.length === 0
                  ? "No workouts finished yet."
                  : needle && !selectedDate
                    ? `Nothing matches “${query.trim()}”.`
                    : "No workouts on this day."}
              </p>
              {/* A brand-new user needs somewhere to go from here (#686). */}
              {entries.length === 0 && (
                <Link
                  href="/workout"
                  data-ripple
                  className="flex min-h-11 items-center rounded-full bg-accent px-5 text-sm font-medium text-accent-foreground"
                >
                  Start a workout
                </Link>
              )}
            </div>
          ) : selectedDate || needle ? (
            <ul className="flex flex-col gap-2">{visibleSessions.map(renderCard)}</ul>
          ) : (
            // Your workouts by week, each with a one-line summary (#783).
            <div className="flex flex-col gap-5">
              {weeks.map((week) => (
                <section
                  key={week.start.getTime()}
                  aria-label={week.label}
                  className="flex flex-col gap-2"
                >
                  <div className="flex min-w-0 items-baseline justify-between gap-3 px-1">
                    <h3 className={`${SECTION_LABEL} shrink-0`}>{week.label}</h3>
                    <p className="min-w-0 truncate text-[13px] tabular-nums text-zinc-500 dark:text-zinc-400">
                      {weekSummaryLine(week.summary, settings.units, week.summary.distance)}
                    </p>
                  </div>
                  <ul className="flex flex-col gap-2">{week.sessions.map(renderCard)}</ul>
                </section>
              ))}
            </div>
          )}
          {!selectedDate && !needle && listedSessions.length > shown && (
            <button
              type="button"
              onClick={() => setShown((count) => count + PAGE_SIZE)}
              className="surface press min-h-11 px-4 text-[15px] font-semibold"
            >
              Show more
            </button>
          )}
        </section>
      </div>
    </main>
  );
}
