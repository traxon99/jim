"use client";

import { CARDIO_SPORT_COLOR } from "@/components/cardio/cardio-sport";
import { ChevronLeft, ChevronRight, Flame, Star, Thermometer } from "@/components/icons/solar";
import {
  CARDIO_STARTS,
  type CardioKind,
  type TrainingDay,
  type WeekSeal,
  buildCalendarMonth,
  dateKey,
  startOfWeek,
} from "@jim/core";
import { type CSSProperties, useMemo } from "react";

const MONTH_FORMAT = new Intl.DateTimeFormat(undefined, { month: "long" });
const WEEKDAY_FORMAT = new Intl.DateTimeFormat(undefined, { weekday: "narrow" });

/** Shading from lightest to darkest, by a day's share of your biggest day's volume. */
export const INTENSITY_LEVELS = [
  "bg-accent/25",
  "bg-accent/50",
  "bg-accent/75 text-accent-foreground",
  "bg-accent text-accent-foreground",
] as const;

export function intensityClass(volume: number, maxVolume: number): string {
  if (volume <= 0) return "";
  const ratio = maxVolume > 0 ? volume / maxVolume : 0;
  if (ratio > 0.75) return INTENSITY_LEVELS[3];
  if (ratio > 0.5) return INTENSITY_LEVELS[2];
  if (ratio > 0.25) return INTENSITY_LEVELS[1];
  return INTENSITY_LEVELS[0];
}

/** A sick day (issue #779): a dashed outline, so it never reads as a volume shade. */
export const SICK_DAY_CLASS = "border border-dashed border-zinc-500 dark:border-zinc-400";

/**
 * A day with cardio (issue #1040): a ring in the sport's color, inside the
 * disc's edge with a gap, so a day lifted too keeps its shade under it.
 */
export const CARDIO_RING_CLASS =
  "pointer-events-none absolute size-(--day-disc) rounded-full border-[2.5px] border-(--sport)";
/** The gap between that ring and a shaded disc. */
const CARDIO_RING_GAP = "shadow-[inset_0_0_0_1.5px_#fff] dark:shadow-[inset_0_0_0_1.5px_#18181b]";

/**
 * A day cell's fill: the volume shade and, on a sick day, the dashed outline
 * as well. A day can be sick and trained (issue #781), so neither hides the other.
 */
export function dayFillClass(shade: string, isSick: boolean): string {
  return [shade, isSick ? SICK_DAY_CLASS : ""].filter(Boolean).join(" ");
}

const LABEL_DATE_FORMAT = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });

/** Screen-reader name for a day cell, so trained and selected days aren't conveyed by color alone. */
export function dayAriaLabel(
  date: Date,
  sessionCount: number,
  isSelected: boolean,
  isSick = false,
  hasPr = false,
  cardio?: CardioKind,
): string {
  const parts = [LABEL_DATE_FORMAT.format(date)];
  if (sessionCount > 0) parts.push(`${sessionCount} workout${sessionCount === 1 ? "" : "s"}`);
  if (hasPr) parts.push("PR");
  if (cardio) {
    const sport = CARDIO_STARTS.find((start) => start.kind === cardio);
    parts.push(sport?.name.toLowerCase() ?? "cardio");
  }
  if (isSick) parts.push("sick day");
  if (isSelected) parts.push("selected");
  return parts.join(", ");
}

type SealInfo = { seal: WeekSeal; count: number; needed: number };

/**
 * How a week row's band looks (issue #950). It hugs the day discs exactly
 * (#952): as tall as a disc, on the disc's centre line, its ends running
 * from the first disc's outer edge to the last's, with the disc's radius
 * (`--day-radius`), so each end disc sits concentric in the band's curve.
 * A met week fills in; a run of met weeks fuses into one shape, rounded
 * only where the run starts and ends. The current week is a dashed outline
 * until it's met. Horizontal inset lives in `.calendar-band` (globals.css).
 */
export function weekBandClass(
  seal: WeekSeal | undefined,
  prevSealed: boolean,
  nextSealed: boolean,
): string {
  if (seal === "open")
    return "inset-y-(--day-gap) rounded-full border-[1.5px] border-dashed border-accent/50";
  if (seal !== "sealed") return "";
  const top = prevSealed ? "top-0" : "top-(--day-gap) rounded-t-(--day-radius)";
  const bottom = nextSealed ? "bottom-0" : "bottom-(--day-gap) rounded-b-(--day-radius)";
  return `bg-accent/15 ${top} ${bottom}`;
}

/** A week's state for a screen reader, since its band is only drawn; each day's label ends with it. */
export function weekGroupLabel(seal: SealInfo | undefined): string | undefined {
  if (!seal) return undefined;
  if (seal.seal === "sealed") return "Week target met";
  if (seal.seal === "open")
    return `${Math.min(seal.count, seal.needed)} of ${seal.needed} this week`;
  return undefined;
}

interface Props {
  month: Date;
  weekStart: number;
  days: Map<string, TrainingDay>;
  selectedDate: Date | null;
  onSelectDate: (date: Date) => void;
  onPrevMonth: () => void;
  onNextMonth: () => void;
  today?: Date;
  /** Sick days (issue #779) as YYYY-MM-DD keys. */
  sickDays?: ReadonlySet<string>;
  /** Days with a PR, as YYYY-MM-DD keys. */
  prDays?: ReadonlySet<string>;
  /** Days with cardio, as YYYY-MM-DD keys, with the sport most of it was (#966, #1040). */
  cardioDays?: ReadonlyMap<string, CardioKind>;
  /** Each week's seal against the streak target, by week start (ms). */
  seals?: ReadonlyMap<number, SealInfo>;
  /** Current streak in weeks. */
  streak?: number;
}

/**
 * History's calendar, always on screen (issue #950). Month grid of round
 * day discs shaded by volume; a week that meets the streak target fills in
 * as one band (rest days inside it, so rest never reads as a gap), and met
 * weeks in a row fuse together. Tap a day to see what happened that day.
 */
export function TrainingCalendarMonth({
  month,
  weekStart,
  days,
  selectedDate,
  onSelectDate,
  onPrevMonth,
  onNextMonth,
  today = new Date(),
  sickDays,
  prDays,
  cardioDays,
  seals,
  streak = 0,
}: Props) {
  const weeks = useMemo(() => buildCalendarMonth(month, weekStart), [month, weekStart]);
  const maxVolume = Math.max(0, ...[...days.values()].map((day) => day.totalVolume));
  const todayKey = dateKey(today);
  const selectedKey = selectedDate ? dateKey(selectedDate) : null;
  const sealOf = (date: Date | undefined) =>
    date ? seals?.get(startOfWeek(date, weekStart).getTime()) : undefined;
  const thisWeek = sealOf(today);
  // The legend's ring takes the color of the latest cardio, one that's on the calendar.
  const latestCardio = [...(cardioDays ?? [])].reduce<[string, CardioKind]>(
    (latest, day) => (day[0] > latest[0] ? day : latest),
    ["", "run"],
  )[1];

  const weekdayLabels = useMemo(() => {
    const reference = new Date(2024, 0, 7 + weekStart); // a Sunday, offset to weekStart
    return Array.from({ length: 7 }, (_, i) => {
      const date = new Date(reference);
      date.setDate(reference.getDate() + i);
      return { key: i, label: WEEKDAY_FORMAT.format(date) };
    });
  }, [weekStart]);

  return (
    <div className="surface flex flex-col gap-2 px-4 pt-3.5 pb-3.5">
      <div className="flex min-h-9 items-center gap-2">
        <h2 className="flex-1 text-xl font-bold tracking-tight">
          {MONTH_FORMAT.format(month)}{" "}
          <span className="font-medium text-zinc-500 dark:text-zinc-400">
            {month.getFullYear()}
          </span>
        </h2>
        <button
          type="button"
          onClick={onPrevMonth}
          aria-label="Previous month"
          data-ripple
          className="press flex h-9 w-9 items-center justify-center rounded-full bg-zinc-900/[0.07] dark:bg-white/[0.12]"
        >
          <ChevronLeft className="h-4 w-4" strokeWidth={2.25} aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={onNextMonth}
          aria-label="Next month"
          data-ripple
          className="press flex h-9 w-9 items-center justify-center rounded-full bg-zinc-900/[0.07] dark:bg-white/[0.12]"
        >
          <ChevronRight className="h-4 w-4" strokeWidth={2.25} aria-hidden="true" />
        </button>
      </div>

      <div className="grid grid-cols-7 text-center text-[11px] font-semibold uppercase tracking-wide text-zinc-500">
        {weekdayLabels.map(({ key, label }) => (
          <span key={key}>{label}</span>
        ))}
      </div>

      <div key={month.getTime()} className="flex flex-col">
        {weeks.map((week, row) => {
          const seal = sealOf(week[0]?.date);
          const band = weekBandClass(
            seal?.seal,
            sealOf(weeks[row - 1]?.[0]?.date)?.seal === "sealed",
            sealOf(weeks[row + 1]?.[0]?.date)?.seal === "sealed",
          );
          return (
            <div
              key={week[0]?.date.toISOString()}
              className="calendar-week relative grid h-(--week-row) grid-cols-7"
              style={{ "--row": row } as CSSProperties}
            >
              {band && (
                <span
                  aria-hidden="true"
                  className={`calendar-band pointer-events-none absolute ${band}`}
                />
              )}
              {week.map(({ date, inMonth }) => {
                const key = dateKey(date);
                const day = days.get(key);
                const isToday = key === todayKey;
                const isSelected = key === selectedKey;
                const isSick = sickDays?.has(key) ?? false;
                const isFuture = key > todayKey;
                const shade = intensityClass(day?.totalVolume ?? 0, maxVolume);
                const cardio = cardioDays?.get(key);

                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => onSelectDate(date)}
                    aria-label={[
                      dayAriaLabel(
                        date,
                        day?.sessionCount ?? 0,
                        isSelected,
                        isSick,
                        prDays?.has(key) ?? false,
                        cardio,
                      ),
                      weekGroupLabel(seal),
                    ]
                      .filter(Boolean)
                      .join(", ")}
                    aria-pressed={isSelected}
                    className="relative flex items-center justify-center"
                  >
                    <span
                      className={`calendar-day flex size-(--day-disc) items-center justify-center rounded-full text-sm tabular-nums ${dayFillClass(
                        shade,
                        isSick,
                      )} ${shade || cardio ? "font-semibold" : ""} ${
                        !inMonth
                          ? "text-zinc-400 dark:text-zinc-600"
                          : isFuture
                            ? "text-zinc-500"
                            : ""
                      } ${isToday && !shade && !cardio ? "font-bold ring-[1.5px] ring-current ring-inset" : ""} ${
                        isSelected
                          ? "ring-2 ring-accent ring-offset-2 ring-offset-white dark:ring-offset-zinc-900"
                          : ""
                      }`}
                    >
                      {date.getDate()}
                    </span>
                    {prDays?.has(key) && (
                      <Star
                        fill="currentColor"
                        className="pointer-events-none absolute top-0 left-[calc(50%+10px)] h-3 w-3 text-amber-500 dark:text-amber-400"
                        aria-hidden="true"
                      />
                    )}
                    {cardio && (
                      <span
                        aria-hidden="true"
                        className={`${CARDIO_RING_CLASS} ${CARDIO_SPORT_COLOR[cardio]} ${
                          shade ? CARDIO_RING_GAP : ""
                        }`}
                      />
                    )}
                    {isSick && (
                      <Thermometer
                        className="pointer-events-none absolute top-0 right-[calc(50%+10px)] h-3 w-3 text-zinc-500 dark:text-zinc-400"
                        strokeWidth={2.25}
                        aria-hidden="true"
                      />
                    )}
                  </button>
                );
              })}
            </div>
          );
        })}
      </div>

      <div className="mt-1 flex items-center justify-between gap-3">
        <span
          className={`flex h-7 items-center gap-1 rounded-full pr-2.5 pl-2 text-sm font-bold tabular-nums ${
            streak > 0
              ? "bg-accent/15 text-accent dark:text-accent"
              : "bg-zinc-900/[0.07] text-zinc-500 dark:bg-white/[0.12]"
          }`}
          aria-label={`${streak} week streak`}
        >
          <Flame className="h-4 w-4" strokeWidth={1.9} aria-hidden="true" />
          {streak} wk
        </span>
        {thisWeek && (
          <span
            className="flex min-w-0 items-center gap-1 text-[13px] font-bold tabular-nums text-zinc-500 dark:text-zinc-400"
            aria-label={`${thisWeek.count} of ${thisWeek.needed} workouts this week`}
          >
            {Array.from({ length: Math.min(thisWeek.needed, 7) }, (_, i) => (
              <span
                // biome-ignore lint/suspicious/noArrayIndexKey: fixed-length pips
                key={i}
                aria-hidden="true"
                className={`h-1.5 w-4 min-w-1.5 shrink rounded-full ${
                  i < thisWeek.count ? "bg-accent" : "bg-zinc-900/[0.08] dark:bg-white/[0.12]"
                }`}
              />
            ))}
            <span className="ml-1">
              {Math.min(thisWeek.count, thisWeek.needed)}/{thisWeek.needed}
            </span>
          </span>
        )}
        {cardioDays && cardioDays.size > 0 ? (
          <span className="flex shrink-0 items-center gap-2.5 text-[13px] font-medium text-zinc-500 dark:text-zinc-400">
            <span className="flex items-center gap-1">
              <span aria-hidden="true" className="h-2.5 w-2.5 rounded-full bg-accent" />
              Lift
            </span>
            <span className={`flex items-center gap-1 ${CARDIO_SPORT_COLOR[latestCardio]}`}>
              <span
                aria-hidden="true"
                className="h-2.5 w-2.5 rounded-full border-2 border-(--sport)"
              />
              Cardio
            </span>
          </span>
        ) : (
          <span className="flex gap-0.5" aria-hidden="true">
            {INTENSITY_LEVELS.map((level) => (
              <span key={level} className={`h-2.5 w-2.5 rounded-full ${level}`} />
            ))}
          </span>
        )}
      </div>
    </div>
  );
}
