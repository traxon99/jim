"use client";

import { RECORDS_PATH } from "@/components/history/pr-list";
import { ChevronRight, type IconComponent, LineChart, Trophy } from "@/components/icons/solar";
import { PAGE_BODY, PageHeader } from "@/components/page-header";
import { IconTile, SETTINGS_GROUP, SETTINGS_ROW } from "@/components/profile/settings-rows";
import type { StatRange } from "@/lib/home/stats";
import Link from "next/link";
import { useState } from "react";
import { MuscleVolume } from "./muscle-volume";
import { RangeControl, TrainingStats, useTrainingStats } from "./training-stats";

/**
 * History's Insights (#783, redesigned #982): the 7/30/90-day hero card, the
 * ways into PRs and Analysis, then this week's muscles and sets per week.
 */
export function HistoryInsights() {
  const [range, setRange] = useState<StatRange>(7);
  const { stats, buckets } = useTrainingStats(range);
  const links: readonly {
    href: string;
    label: string;
    value?: string;
    Icon: IconComponent;
    tile: string;
  }[] = [
    {
      href: RECORDS_PATH,
      label: "PRs",
      value: stats.current.prs > 0 ? `${stats.current.prs} new` : undefined,
      Icon: Trophy,
      tile: "bg-yellow-500",
    },
    { href: "/portal", label: "Analysis", Icon: LineChart, tile: "bg-blue-600" },
  ];

  return (
    <main className="flex flex-1 flex-col">
      <PageHeader title="Insights" back={{ href: "/history", label: "History" }} />
      <div className={PAGE_BODY}>
        <div className="flex flex-col gap-3">
          <RangeControl range={range} onChange={setRange} />
          <TrainingStats range={range} stats={stats} buckets={buckets} />
          <ul className={SETTINGS_GROUP}>
            {links.map(({ href, label, value, Icon, tile }) => (
              <li key={href}>
                <Link href={href} data-ripple className={SETTINGS_ROW}>
                  <IconTile icon={Icon} className={tile} />
                  <span className="flex-1 font-medium">{label}</span>
                  {value && <span className="text-zinc-500 tabular-nums">{value}</span>}
                  <ChevronRight
                    className="h-4 w-4 shrink-0 text-zinc-400"
                    strokeWidth={2}
                    aria-hidden="true"
                  />
                </Link>
              </li>
            ))}
          </ul>
        </div>
        <MuscleVolume />
      </div>
    </main>
  );
}
