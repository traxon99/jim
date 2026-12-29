"use client";

import { BodyweightChart } from "@/components/bodyweight/bodyweight-chart";
import {
  Bandage,
  Camera,
  ChevronRight,
  type IconComponent,
  PersonStanding,
  Plus,
  Scale,
} from "@/components/icons/solar";
import { PainScale } from "@/components/injuries/pain-scale";
import { PhotoStrip } from "@/components/photos/photo-strip";
import { IconTile } from "@/components/profile/settings-rows";
import {
  TRACKED_MEASUREMENT_KINDS,
  bodyweightSeries,
  measurementSeries,
} from "@/lib/bodyweight/series";
import { db } from "@/lib/db/schema";
import { logPain, sortOpenInjuries } from "@/lib/injuries";
import { useInjuries, useTodayKey } from "@/lib/injuries/use-injuries";
import { useProgressPhotos } from "@/lib/photos/use-photos";
import { DEFAULT_SETTINGS } from "@/lib/settings";
import { formatDayKey, injuryAreaLabel, todaysPain } from "@jim/core";
import { useLiveQuery } from "dexie-react-hooks";
import Link from "next/link";

const MEASUREMENT_LABELS: Record<(typeof TRACKED_MEASUREMENT_KINDS)[number], string> = {
  waist: "Waist",
  chest: "Chest",
  arms: "Arms",
  body_fat: "Body fat",
  neck: "Neck",
  hips: "Hips",
  thighs: "Thighs",
  calves: "Calves",
};

/** Body tab on your own profile (#752): previews with links to full pages. */
export function ProfileBodyTab() {
  const settings = useLiveQuery(() => db.settings.get("me"), []) ?? DEFAULT_SETTINGS;
  const measurements = useLiveQuery(() => db.bodyMeasurements.toArray(), []) ?? [];
  const injuryData = useInjuries();
  const today = useTodayKey();
  const photoCount = useProgressPhotos()?.length ?? null;

  const weightPoints = bodyweightSeries(measurements, settings.units).slice(-30);
  const latestMeasurements = TRACKED_MEASUREMENT_KINDS.map((kind) => {
    const points = measurementSeries(measurements, kind, settings.units);
    const latest = points.at(-1);
    return latest ? { kind, value: latest.value } : null;
  }).filter((row): row is NonNullable<typeof row> => row !== null);

  const injuries = sortOpenInjuries(
    (injuryData?.injuries ?? []).filter((injury) => !injury.healedOn),
  );
  const checkins = injuryData?.checkins ?? [];

  return (
    <div className="px-4 pb-4">
      <div className="surface flex flex-col divide-y divide-zinc-900/10 py-1 dark:divide-white/10">
        <BodySection
          icon={Scale}
          tint="bg-sky-500"
          title="Bodyweight"
          href="/profile/weight"
          empty={weightPoints.length === 0 ? "Log" : null}
        >
          <BodyweightChart points={weightPoints} unit={settings.units} />
        </BodySection>

        {latestMeasurements.length > 0 && (
          <BodySection
            icon={PersonStanding}
            tint="bg-teal-500"
            title="Measurements"
            href="/profile/measurements"
          >
            <ul className="flex flex-col divide-y divide-zinc-900/10 dark:divide-white/10">
              {latestMeasurements.map((row) => (
                <li key={row.kind} className="flex justify-between py-2 text-sm">
                  <span>{MEASUREMENT_LABELS[row.kind]}</span>
                  <span className="tabular-nums font-medium">
                    {row.value} {settings.units === "kg" ? "cm" : "in"}
                  </span>
                </li>
              ))}
            </ul>
          </BodySection>
        )}

        <BodySection
          icon={Camera}
          tint="bg-purple-500"
          title="Photos"
          href="/profile/photos"
          empty={photoCount === 0 ? "Add" : null}
        >
          <PhotoStrip />
        </BodySection>

        <BodySection
          icon={Bandage}
          tint="bg-red-500"
          title="Injuries"
          href="/profile/injuries"
          value={injuries.length === 0 ? "None open" : null}
        >
          {injuries.length === 0 ? null : (
            <ul className="flex flex-col gap-3">
              {injuries.map((injury) => {
                const label = injuryAreaLabel(injury.area, injury.side);
                return (
                  <li key={injury.id} className="flex flex-col gap-2">
                    <div className="flex flex-col gap-0.5">
                      <span className="font-medium">{label}</span>
                      <span className="text-xs text-zinc-500 dark:text-zinc-500">
                        Since {formatDayKey(injury.startedOn, today)}
                      </span>
                    </div>
                    <PainScale
                      value={todaysPain(checkins, injury.id, today)}
                      label={`${label} pain today`}
                      onChange={(level) => void logPain(injury, level, today)}
                    />
                  </li>
                );
              })}
            </ul>
          )}
        </BodySection>
      </div>
    </div>
  );
}

/**
 * One Body section as a row of the grouped list (#978): icon tile, title and a chevron to its
 * full page, with a Log / Add pill or a value on the row when there's nothing
 * to preview yet, instead of a "No … yet" line.
 */
function BodySection({
  icon,
  tint,
  title,
  href,
  empty = null,
  value = null,
  children,
}: {
  icon: IconComponent;
  tint: string;
  title: string;
  href: string;
  /** Pill label when the section has nothing to show yet. */
  empty?: string | null;
  value?: string | null;
  children?: React.ReactNode;
}) {
  const bare = empty !== null || value !== null;
  return (
    <section className="flex flex-col gap-3 px-4 py-2">
      <Link href={href} data-ripple className="flex min-h-11 items-center gap-3">
        <IconTile icon={icon} className={tint} />
        <h3 className="flex-1 text-base font-semibold">{title}</h3>
        {empty && (
          <span className="flex h-8 items-center gap-1 rounded-full bg-zinc-900/[0.07] pr-3 pl-2.5 text-sm font-semibold dark:bg-white/[0.12]">
            <Plus className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
            {empty}
          </span>
        )}
        {value && <span className="text-[15px] text-zinc-500 dark:text-zinc-500">{value}</span>}
        <ChevronRight
          className="h-4 w-4 text-zinc-400 dark:text-zinc-600"
          strokeWidth={1.75}
          aria-hidden="true"
        />
      </Link>
      {!bare && children}
    </section>
  );
}
