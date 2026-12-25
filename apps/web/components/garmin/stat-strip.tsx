import type { ReactNode } from "react";

export interface GarminStat {
  label: string;
  /** Null shows a dash; undefined a skeleton while it's on its way. */
  value: string | null | undefined;
  unit?: string;
}

/** Big numbers side by side with hairlines between: "119 bpm Average · 152 bpm Max". */
export function StatStrip({ stats }: { stats: readonly GarminStat[] }) {
  return (
    <dl className="mt-3.5 grid auto-cols-fr grid-flow-col">
      {stats.map((stat) => (
        <div
          key={stat.label}
          className="flex min-w-0 flex-col-reverse not-first:border-l not-first:border-zinc-200/80 not-first:pl-3.5 dark:not-first:border-zinc-800"
        >
          <dt className="text-[13px] font-medium text-zinc-500 dark:text-zinc-400">{stat.label}</dt>
          <dd className="flex h-[26px] items-baseline text-2xl leading-[26px] font-bold tracking-[-0.02em] tabular-nums">
            {stat.value === undefined ? (
              <span
                aria-hidden="true"
                className="skeleton-block h-[18px] w-[52px] self-center rounded-full"
              />
            ) : (
              <>
                {stat.value ?? "–"}
                {stat.value !== null && stat.unit && (
                  <span className="ml-0.5 text-sm font-semibold tracking-normal text-zinc-500 dark:text-zinc-400">
                    {stat.unit}
                  </span>
                )}
              </>
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** A card's title with "Garmin CIRQA" under it, which Garmin's brand rules ask for beside its data. */
export function GarminCardHead({
  title,
  source,
  end,
}: {
  title: string;
  source: string;
  end?: ReactNode;
}) {
  return (
    <div className="flex items-center gap-3">
      <div className="min-w-0 flex-1">
        <h2 className="text-[17px] leading-tight font-bold tracking-[-0.01em]">{title}</h2>
        <p className="truncate text-sm text-zinc-500 dark:text-zinc-400">{source}</p>
      </div>
      {end}
    </div>
  );
}
