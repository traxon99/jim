import { CARDIO_SPORT_COLOR, CARDIO_SPORT_ICON } from "@/components/cardio/cardio-sport";
import { SECTION_LABEL } from "@/components/page-header";
import type { SessionDetailExercise } from "@/lib/history/session-detail-entries";
import type { SessionCardioRecord } from "@/lib/workout/use-session-cardio-records";
import {
  type CardioStat,
  type CardioWorkoutSummary,
  type DistanceUnit,
  cardioMetricLabel,
  cardioProfile,
  cardioSplitRows,
} from "@jim/core";
import type { ReactNode } from "react";

/** The pieces a finished cardio workout is shown with (issue #1040), on the finish screen and in History. */

function StatValue({ stat, unitClass }: { stat: CardioStat; unitClass: string }) {
  return (
    <>
      {stat.value}
      {stat.unit && (
        <span className={`ml-0.5 font-semibold tracking-normal text-zinc-500 ${unitClass}`}>
          {stat.unit}
        </span>
      )}
    </>
  );
}

/** Distance first, big; the time and pace under it. */
export function CardioHero({
  summary,
  meta,
  actions,
}: {
  summary: CardioWorkoutSummary;
  meta?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <section className="surface allow-pwa-select flex flex-col p-4">
      {meta && (
        <div className="mb-2.5 flex min-w-0 items-center gap-2 text-sm text-zinc-500">{meta}</div>
      )}
      <p className="text-[44px] leading-none font-extrabold tracking-[-0.03em] tabular-nums">
        <span className="sr-only">{summary.hero.label} </span>
        <StatValue stat={summary.hero} unitClass="text-xl font-bold" />
      </p>
      {summary.stats.length > 0 && (
        <dl className="mt-3 grid auto-cols-fr grid-flow-col gap-3">
          {summary.stats.map((stat) => (
            <div key={stat.label} className="flex min-w-0 flex-col-reverse">
              <dt className="text-[13px] font-medium text-zinc-500 dark:text-zinc-400">
                {stat.label}
              </dt>
              <dd className="text-xl leading-tight font-bold tracking-[-0.02em] tabular-nums">
                <StatValue stat={stat} unitClass="text-[13px]" />
              </dd>
            </div>
          ))}
        </dl>
      )}
      {actions && <div className="mt-4 flex gap-2">{actions}</div>}
    </section>
  );
}

/** The cardio records the workout beat, as they stood that day. */
export function CardioRecordStrip({ records }: { records: readonly SessionCardioRecord[] }) {
  if (records.length === 0) return null;
  return (
    <ul
      aria-label="Records"
      className="-mx-4 flex min-w-0 snap-x snap-mandatory scroll-px-4 gap-2.5 overflow-x-auto px-4 [scrollbar-width:none]"
    >
      {records.map((record) => {
        const Icon = CARDIO_SPORT_ICON[record.kind];
        return (
          <li
            key={record.key}
            className="surface flex shrink-0 snap-start items-center gap-2.5 py-3 pr-4 pl-3 [--surface-radius:var(--radius-tile)]"
          >
            <span className="record-medal flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-amber-900">
              <Icon className="h-[18px] w-[18px]" strokeWidth={1.75} aria-hidden="true" />
            </span>
            <span className="flex flex-col">
              <span className="text-[15px] leading-tight font-semibold">{record.label}</span>
              <span className="text-[13.5px] text-zinc-500 tabular-nums">
                <span className="font-semibold text-amber-700 dark:text-amber-400">
                  {record.value}
                </span>
                {record.previous && ` · was ${record.previous}`}
              </span>
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/** Each GPS-tracked set's miles or kilometers as bars; nothing for sets typed in. */
export function CardioSplits({
  groups,
  unit,
}: {
  groups: readonly SessionDetailExercise[];
  unit: DistanceUnit;
}) {
  const tracked = groups.flatMap((group) => {
    const kind = group.cardioKind;
    if (!kind) return [];
    return group.sets.flatMap((set) => {
      const rows = cardioSplitRows(set, kind, unit);
      return rows.length > 0 ? [{ set, kind, rows, name: group.exerciseName }] : [];
    });
  });
  return tracked.map(({ set, kind, rows, name }) => (
    <section
      key={set.id}
      aria-label={`${name} splits`}
      className={`surface flex flex-col p-4 ${CARDIO_SPORT_COLOR[kind]}`}
    >
      <h2 className={`flex justify-between ${SECTION_LABEL}`}>
        <span>{tracked.length > 1 ? `${name} · splits` : "Splits"}</span>
        <span>{cardioMetricLabel(cardioProfile(kind), unit)}</span>
      </h2>
      <ol className="mt-2 flex flex-col gap-1.5">
        {rows.map((row) => (
          <li
            key={row.label}
            className="grid grid-cols-[2rem_minmax(0,1fr)_3.25rem] items-center text-[15px] tabular-nums"
          >
            <span className="text-[13px] font-semibold text-zinc-500">{row.label}</span>
            <span
              aria-hidden="true"
              className={`h-5 min-w-1.5 rounded-md bg-(--sport) ${row.fastest ? "" : "opacity-30"}`}
              style={{ width: `${Math.round(row.share * 100)}%` }}
            />
            <span className="text-right font-semibold">
              {row.value}
              {row.fastest && <span className="sr-only"> fastest</span>}
            </span>
          </li>
        ))}
      </ol>
    </section>
  ));
}
