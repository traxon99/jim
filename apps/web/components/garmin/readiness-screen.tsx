"use client";

import { PAGE_BODY, PageHeader } from "@/components/page-header";
import { smoothPath } from "@/lib/charts/smooth-path";
import {
  refreshGarminConnection,
  refreshGarminReadiness,
  useReadiness,
} from "@/lib/garmin/use-garmin";
import { useTodayKey } from "@/lib/injuries/use-injuries";
import {
  type GarminDay,
  READINESS_LEARNING_DAYS,
  READINESS_LEVEL_LABELS,
  READINESS_METRIC_LABELS,
  type Readiness,
  type ReadinessMetric,
  SLEEP_STAGES,
  type SleepStage,
  formatReadinessValue,
  formatSleep,
  garminSource,
} from "@jim/core";
import Link from "next/link";
import { LEVEL_TEXT, ReadinessSkeleton } from "./readiness-parts";

const CARD_TITLE = "text-[17px] leading-tight font-bold tracking-[-0.01em]";
const BIG_WORD = "font-extrabold tracking-[-0.03em]";

const TIME = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const SHORT_DAY = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });

/** Where today sits against the usual range: the green stretch is one standard deviation each way. */
function RangeBar({ metric }: { metric: ReadinessMetric }) {
  if (metric.deviation === null) return null;
  const x = Math.min(80, Math.max(6, 43 + metric.deviation * 16));
  return (
    <svg viewBox="0 0 86 16" className="h-4 w-[86px] shrink-0" aria-hidden="true">
      <rect x="0" y="6" width="86" height="4" rx="2" className="fill-zinc-500/15" />
      <rect x="27" y="6" width="32" height="4" rx="2" className="fill-green-600/45" />
      <circle
        cx={x}
        cy="8"
        r="6"
        className={
          metric.worse
            ? "fill-orange-700 dark:fill-orange-300"
            : "fill-green-700 dark:fill-green-400"
        }
      />
    </svg>
  );
}

function MetricRow({ metric }: { metric: ReadinessMetric }) {
  return (
    <li className="flex min-h-[52px] items-center gap-3 px-4 py-2">
      <span className="flex min-w-0 flex-1 flex-col text-base leading-snug font-medium">
        {READINESS_METRIC_LABELS[metric.key]}
        {metric.usual !== null && (
          <span className="text-sm font-normal text-zinc-500 tabular-nums dark:text-zinc-400">
            Usually {formatReadinessValue(metric.key, metric.usual)}
          </span>
        )}
      </span>
      <RangeBar metric={metric} />
      <span className="w-[78px] shrink-0 text-right text-lg font-bold tracking-[-0.02em] tabular-nums">
        {formatReadinessValue(metric.key, metric.value)}
      </span>
    </li>
  );
}

function SummaryCard({ readiness, source }: { readiness: Readiness; source: string }) {
  return (
    <section className="surface flex flex-col overflow-hidden pt-4 pb-1">
      <div className="flex items-start justify-between gap-3 px-4 text-sm text-zinc-500 dark:text-zinc-400">
        <span>{source}</span>
        <span>Today</span>
      </div>
      {readiness.status === "ready" ? (
        <h2 className={`px-4 text-[44px] leading-tight ${BIG_WORD} ${LEVEL_TEXT[readiness.level]}`}>
          {READINESS_LEVEL_LABELS[readiness.level]}
        </h2>
      ) : (
        <h2 className={`px-4 pb-2 text-[32px] leading-tight ${BIG_WORD}`}>
          {readiness.status === "learning"
            ? `Day ${readiness.day} of ${READINESS_LEARNING_DAYS}`
            : "Not synced"}
        </h2>
      )}
      {readiness.status === "learning" && (
        <div className="mx-4 my-2 flex gap-1" aria-hidden="true">
          {Array.from({ length: READINESS_LEARNING_DAYS }, (_, i) => (
            <span
              // biome-ignore lint/suspicious/noArrayIndexKey: fixed-length segments
              key={i}
              className={`h-2 flex-1 rounded-full ${
                i < readiness.day ? "bg-accent" : "bg-zinc-900/[0.08] dark:bg-white/[0.12]"
              }`}
            />
          ))}
        </div>
      )}
      {readiness.status !== "none" && (
        <ul className="allow-pwa-select mt-2 flex flex-col divide-y divide-zinc-200/80 dark:divide-zinc-800">
          {readiness.metrics.map((metric) => (
            <MetricRow key={metric.key} metric={metric} />
          ))}
        </ul>
      )}
    </section>
  );
}

const STAGE_LABEL: Record<SleepStage, string> = {
  awake: "Awake",
  rem: "REM",
  light: "Light",
  deep: "Deep",
};
const STAGE_FILL: Record<SleepStage, string> = {
  awake: "fill-orange-400",
  rem: "fill-cyan-600 dark:fill-cyan-400",
  light: "fill-indigo-300 dark:fill-indigo-600",
  deep: "fill-indigo-700 dark:fill-indigo-400",
};
const STAGE_DOT: Record<SleepStage, string> = {
  awake: "bg-orange-400",
  rem: "bg-cyan-600 dark:bg-cyan-400",
  light: "bg-indigo-300 dark:bg-indigo-600",
  deep: "bg-indigo-700 dark:bg-indigo-400",
};

const CHART_WIDTH = 329;

function SleepCard({ day, source }: { day: GarminDay; source: string }) {
  if (day.sleepSeconds === null) return null;
  const spans = day.sleepSpans ?? [];
  const from = Math.min(...spans.map(([, start]) => start));
  const to = Math.max(...spans.map(([, , end]) => end));
  const seconds: Record<SleepStage, number | null> = {
    awake: day.awakeSeconds,
    rem: day.remSeconds,
    light: day.lightSeconds,
    deep: day.deepSeconds,
  };
  const x = (at: number) => ((at - from) / (to - from)) * CHART_WIDTH;
  return (
    <section className="surface flex flex-col p-4">
      <CardHead title="Sleep" source={source} value={formatSleep(day.sleepSeconds)} />
      {spans.length > 0 && to > from && (
        <>
          <svg
            viewBox={`0 0 ${CHART_WIDTH} 78`}
            className="mt-3.5 w-full"
            role="img"
            aria-label={`Asleep ${TIME.format(from * 1000)} to ${TIME.format(to * 1000)}`}
          >
            {spans.map(([stage, start, end]) => (
              <rect
                key={`${stage}-${start}`}
                x={x(start)}
                y={SLEEP_STAGES.indexOf(stage) * 20}
                width={Math.max(2, x(end) - x(start) - 1.5)}
                height="18"
                rx="4"
                className={STAGE_FILL[stage]}
              />
            ))}
          </svg>
          <div className="mt-1 flex justify-between text-xs text-zinc-500 tabular-nums dark:text-zinc-400">
            <span>{TIME.format(from * 1000)}</span>
            <span>{TIME.format(to * 1000)}</span>
          </div>
        </>
      )}
      <ul className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1 text-xs text-zinc-500 tabular-nums dark:text-zinc-400">
        {SLEEP_STAGES.map((stage) => {
          const value = seconds[stage];
          return value === null ? null : (
            <li key={stage} className="flex items-center gap-1">
              <span aria-hidden="true" className={`h-2 w-2 rounded-full ${STAGE_DOT[stage]}`} />
              {STAGE_LABEL[stage]}{" "}
              {value < 3600 ? `${Math.round(value / 60)}m` : formatSleep(value)}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function CardHead({ title, source, value }: { title: string; source: string; value: string }) {
  return (
    <div className="flex items-center gap-3">
      <div className="min-w-0 flex-1">
        <h2 className={CARD_TITLE}>{title}</h2>
        <p className="truncate text-sm text-zinc-500 dark:text-zinc-400">{source}</p>
      </div>
      <span className="text-xl font-bold tracking-[-0.02em] tabular-nums">{value}</span>
    </div>
  );
}

const DAY_MS = 86_400_000;
const dayNumber = (key: string) => Date.parse(`${key}T12:00:00Z`) / DAY_MS;

/** HRV over the last four weeks against the usual range. */
function HrvCard({
  days,
  today,
  metric,
  source,
}: {
  days: readonly GarminDay[];
  today: string;
  metric: ReadinessMetric | undefined;
  source: string;
}) {
  const last = dayNumber(today);
  const points = days.flatMap((day) => {
    const age = last - dayNumber(day.day);
    return day.hrv !== null && age >= 0 && age < 28 ? [{ at: 27 - age, value: day.hrv }] : [];
  });
  const latest = points.at(-1);
  if (points.length < 2 || !latest) return null;
  const { low = null, high = null } = metric ?? {};
  const values = [
    ...points.map((p) => p.value),
    ...(low === null ? [] : [low]),
    ...(high === null ? [] : [high]),
  ];
  const min = Math.min(...values) - 2;
  const max = Math.max(...values) + 2;
  const right = CHART_WIDTH - 28;
  const x = (at: number) => 6 + (at / 27) * (right - 12);
  const y = (value: number) => 100 - ((value - min) / (max - min)) * 94;
  const first = points[0]?.at ?? 0;
  const start = new Date(`${today}T12:00:00`);
  start.setDate(start.getDate() - (27 - first));
  const tone = metric?.worse
    ? "fill-orange-700 dark:fill-orange-300"
    : "fill-green-700 dark:fill-green-400";
  return (
    <section className="surface flex flex-col p-4">
      <CardHead title="HRV" source={source} value={`${Math.round(latest.value)} ms`} />
      <svg
        viewBox={`0 0 ${CHART_WIDTH} 106`}
        className="mt-3 w-full overflow-visible"
        role="img"
        aria-label={`HRV over ${points.length} nights, ${Math.round(Math.min(...points.map((p) => p.value)))} to ${Math.round(Math.max(...points.map((p) => p.value)))} ms`}
      >
        {low !== null && high !== null && (
          <>
            <rect
              x="0"
              y={y(high)}
              width={right}
              height={y(low) - y(high)}
              rx="6"
              className="fill-green-700/12 dark:fill-green-400/15"
            />
            <ChartLabel y={y(high) + 4}>{Math.round(high)}</ChartLabel>
            <ChartLabel y={y(low) + 4}>{Math.round(low)}</ChartLabel>
          </>
        )}
        <path
          d={smoothPath(points.map((p) => [x(p.at), y(p.value)] as const))}
          fill="none"
          strokeWidth="2"
          strokeLinejoin="round"
          strokeLinecap="round"
          className="stroke-current"
        />
        <circle
          cx={x(latest.at)}
          cy={y(latest.value)}
          r="5"
          strokeWidth="2"
          className={`stroke-white dark:stroke-zinc-900 ${tone}`}
        />
      </svg>
      <div className="mt-1 flex justify-between pr-7 text-xs text-zinc-500 dark:text-zinc-400">
        <span>{SHORT_DAY.format(start)}</span>
        <span>Today</span>
      </div>
    </section>
  );
}

function ChartLabel({ y, children }: { y: number; children: number }) {
  return (
    <text
      x={CHART_WIDTH}
      y={y}
      textAnchor="end"
      className="fill-zinc-500 text-[11px] font-medium dark:fill-zinc-400"
    >
      {children}
    </text>
  );
}

/** Lift → Readiness (issue #966): how recovered you are today, against your own last four weeks. */
export function ReadinessScreen() {
  const load = useReadiness();
  const today = useTodayKey();
  return (
    <main className="route-fade flex flex-1 flex-col">
      <PageHeader title="Readiness" back={{ href: "/workout", label: "Lift" }} />
      <div className={PAGE_BODY}>
        {load.status === "loading" && <ReadinessSkeleton />}
        {load.status === "error" && (
          <div className="flex flex-col items-start gap-3">
            <p role="alert" className="px-1 text-sm text-red-600 dark:text-red-400">
              {load.error}
            </p>
            <button
              type="button"
              onClick={() => void refreshGarminConnection().then(refreshGarminReadiness)}
              className="press min-h-11 rounded-full bg-zinc-900/[0.07] px-5 text-[15px] font-semibold dark:bg-white/[0.12]"
            >
              Try again
            </button>
          </div>
        )}
        {load.status === "off" && (
          <Link
            href="/profile/settings/connections/garmin"
            data-ripple
            className="press flex min-h-13 items-center justify-center rounded-full bg-accent px-4 text-[17px] font-semibold text-accent-foreground"
          >
            Set up Garmin Connect
          </Link>
        )}
        {load.status === "ready" && (
          <ReadinessBody
            readiness={load.value.readiness}
            days={load.value.days}
            today={today}
            source={garminSource(load.value.deviceName)}
          />
        )}
      </div>
    </main>
  );
}

function ReadinessBody({
  readiness,
  days,
  today,
  source,
}: {
  readiness: Readiness;
  days: readonly GarminDay[];
  today: string;
  source: string;
}) {
  const current = days.find((day) => day.day === today);
  const hrv =
    readiness.status === "none" ? undefined : readiness.metrics.find((m) => m.key === "hrv");
  return (
    <>
      <SummaryCard readiness={readiness} source={source} />
      {readiness.status !== "learning" && (
        <>
          {current && <SleepCard day={current} source={source} />}
          <HrvCard days={days} today={today} metric={hrv} source={source} />
        </>
      )}
    </>
  );
}
