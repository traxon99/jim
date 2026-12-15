"use client";

import { PAGE_BODY, PageHeader } from "@/components/page-header";
import { useBootTask } from "@/lib/boot/use-boot-task";
import { type ReactNode, useEffect, useState } from "react";

/**
 * Loading skeletons (#944): grey blocks in the shape of the screen that's on
 * its way, so content fades into space that was already there instead of
 * popping in and pushing things around. Styles live in globals.css
 * (`.skeleton-block`, `.skeleton`, `.skeleton-delayed`, `.skeleton-reveal`).
 */
export function SkeletonBlock({ className = "" }: { className?: string }) {
  return <div aria-hidden="true" className={`skeleton-block ${className}`} />;
}

/**
 * A tab screen still reading its data: the real header, then a skeleton of
 * the body. Local-first tabs are nearly always ready on the first frame, so
 * the body stays invisible for 150ms and only shows if loading runs longer.
 * Like `LoadingText`, it holds the boot splash during a cold open.
 */
export function SkeletonScreen({
  title,
  eyebrow,
  children,
}: {
  title: string;
  eyebrow?: string;
  children: ReactNode;
}) {
  useBootTask(true);
  return (
    <main className="flex flex-1 flex-col" aria-busy="true">
      <PageHeader title={title} eyebrow={eyebrow} />
      <p className="sr-only">Loading…</p>
      <div className={`${PAGE_BODY} skeleton-delayed`} aria-hidden="true">
        {children}
      </div>
    </main>
  );
}

/** The longest reveal: 240ms plus the 210ms stagger cap, with margin. */
const REVEAL_MS = 500;

/**
 * The class for content that replaced a skeleton: it rises into place, each
 * child 30ms after the one above (or as one piece with `"one"`). It plays
 * once: the class drops after the reveal, because hidden tabs stay mounted
 * and a CSS animation replays whenever its tab comes back from
 * `display: none`, and children mounted later would rise in too.
 */
export function useSkeletonReveal(loading: boolean, kind: "stagger" | "one" = "stagger"): string {
  const [revealing, setRevealing] = useState(loading);
  useEffect(() => {
    if (loading || !revealing) return;
    const timer = setTimeout(() => setRevealing(false), REVEAL_MS);
    return () => clearTimeout(timer);
  }, [loading, revealing]);
  if (!revealing) return "";
  return kind === "stagger" ? "skeleton-reveal-stagger" : "skeleton-reveal";
}

/** Lift (`workout-home.tsx`): week strip, today's card, the three start tiles, other routines. */
export function LiftSkeleton({ eyebrow }: { eyebrow: string }) {
  return (
    <SkeletonScreen title="Lift" eyebrow={eyebrow}>
      <div className="surface flex justify-between px-3 py-3">
        {Array.from({ length: 7 }, (_, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: fixed placeholder count
          <div key={i} className="flex flex-col items-center gap-2">
            <SkeletonBlock className="h-9 w-9 rounded-full" />
            <SkeletonBlock className="h-2 w-7 rounded-full" />
          </div>
        ))}
      </div>
      <div className="surface flex flex-col gap-3 p-4">
        <SkeletonBlock className="h-2.5 w-10 rounded-full" />
        <div className="flex items-center gap-3">
          <SkeletonBlock className="h-8 w-8 rounded-[10px]" />
          <SkeletonBlock className="h-5 w-28 rounded-full" />
        </div>
        <SkeletonBlock className="h-3 w-44 rounded-full" />
        <SkeletonBlock className="mt-1 h-13 w-full rounded-control" />
      </div>
      <div className="grid grid-cols-3 gap-2">
        {Array.from({ length: 3 }, (_, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: fixed placeholder count
          <div key={i} className="surface flex h-25 flex-col gap-2 rounded-tile p-3">
            <SkeletonBlock className="h-7.5 w-7.5 rounded-[9px]" />
            <SkeletonBlock className="mt-auto h-3 w-14 rounded-full" />
            <SkeletonBlock className="h-2 w-18 rounded-full" />
          </div>
        ))}
      </div>
      <div className="flex flex-col gap-2">
        <SkeletonBlock className="mx-1 h-2.5 w-28 rounded-full" />
        <div className="surface flex flex-col gap-4 p-4">
          <SkeletonRow />
          <SkeletonRow />
        </div>
      </div>
    </SkeletonScreen>
  );
}

/** Plan (`routines-list.tsx`): the segmented control, the program card and its weekdays. */
export function PlanSkeleton() {
  return (
    <SkeletonScreen title="Plan">
      <SkeletonBlock className="h-13 w-full rounded-seg" />
      <div className="surface flex flex-col gap-3 p-4">
        <div className="flex items-start justify-between">
          <SkeletonBlock className="mt-3 h-2.5 w-14 rounded-full" />
          <SkeletonBlock className="h-11 w-32 rounded-control" />
        </div>
        <SkeletonBlock className="h-6 w-36 rounded-full" />
        <SkeletonBlock className="h-3 w-32 rounded-full" />
        <SkeletonBlock className="h-1.5 w-full rounded-full" />
        <div className="mt-2 flex flex-col gap-5">
          {Array.from({ length: 7 }, (_, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: fixed placeholder count
            <div key={i} className="flex items-center gap-4">
              <SkeletonBlock className="h-2.5 w-8 rounded-full" />
              <SkeletonBlock className="h-6.5 w-6.5 rounded-lg" />
              <SkeletonBlock className={`h-3.5 rounded-full ${i % 2 ? "w-20" : "w-12"}`} />
            </div>
          ))}
        </div>
      </div>
    </SkeletonScreen>
  );
}

/** History (`history-home.tsx`): this week's totals and workout cards with their exercise rows. */
export function HistorySkeleton() {
  return (
    <SkeletonScreen title="History">
      {/* The always-on calendar card (#950): header, five week rows, footer. */}
      <div className="surface flex flex-col gap-3 px-4 py-3.5">
        <div className="flex items-center justify-between">
          <SkeletonBlock className="h-5 w-36 rounded-full" />
          <SkeletonBlock className="h-9 w-20 rounded-full" />
        </div>
        <SkeletonBlock className="h-[236px] w-full rounded-row" />
        <SkeletonBlock className="h-7 w-16 rounded-full" />
      </div>
      <div className="flex flex-col gap-2">
        <div className="flex justify-between px-1">
          <SkeletonBlock className="h-2.5 w-20 rounded-full" />
          <SkeletonBlock className="h-2.5 w-48 rounded-full" />
        </div>
        <WorkoutCardSkeleton rows={5} />
        <WorkoutCardSkeleton rows={4} />
        <WorkoutCardSkeleton rows={4} />
      </div>
    </SkeletonScreen>
  );
}

function WorkoutCardSkeleton({ rows }: { rows: number }) {
  const widths = ["w-32", "w-36", "w-24", "w-28", "w-34"];
  return (
    <div className="surface flex flex-col gap-3 p-4">
      <div className="flex items-center gap-3">
        <SkeletonBlock className="h-8 w-8 rounded-[10px]" />
        <div className="flex flex-col gap-2">
          <SkeletonBlock className="h-4 w-28 rounded-full" />
          <SkeletonBlock className="h-2.5 w-36 rounded-full" />
        </div>
      </div>
      <div className="flex flex-col gap-3 pl-11">
        {widths.slice(0, rows).map((width) => (
          <div key={width} className="flex justify-between">
            <SkeletonBlock className={`h-3 rounded-full ${width}`} />
            <SkeletonBlock className="h-3 w-14 rounded-full" />
          </div>
        ))}
      </div>
    </div>
  );
}

function SkeletonRow() {
  return (
    <div className="flex items-center gap-3">
      <SkeletonBlock className="h-8 w-8 rounded-[10px]" />
      <div className="flex flex-1 flex-col gap-2">
        <SkeletonBlock className="h-3.5 w-16 rounded-full" />
        <SkeletonBlock className="h-2.5 w-20 rounded-full" />
      </div>
      <SkeletonBlock className="h-11 w-11 rounded-full" />
    </div>
  );
}

/** Friends' week rings (`week-rings-strip.tsx`): four rings with a name and a count under each. */
export function WeekRingsSkeleton() {
  return (
    <div
      aria-hidden="true"
      className="skeleton -mx-4 flex w-full min-w-0 max-w-full gap-4 overflow-hidden px-4 pt-1 pb-3"
    >
      {Array.from({ length: 4 }, (_, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: fixed placeholder count
        <div key={i} className="flex w-[4.5rem] shrink-0 flex-col items-center gap-1.5">
          <SkeletonBlock className="h-16 w-16 rounded-full" />
          <SkeletonBlock className="mt-0.5 h-2.5 w-9 rounded-full" />
          <SkeletonBlock className="h-2 w-7 rounded-full" />
        </div>
      ))}
    </div>
  );
}

/** The Friends feed (`friends-feed.tsx`): two workout posts, hairline between. */
export function FriendsFeedSkeleton() {
  useBootTask(true);
  return (
    <div aria-busy="true">
      <p className="sr-only">Loading…</p>
      <div
        aria-hidden="true"
        className="skeleton flex flex-col divide-y divide-zinc-200 dark:divide-zinc-800"
      >
        <FeedPostSkeleton />
        <FeedPostSkeleton />
      </div>
    </div>
  );
}

function FeedPostSkeleton() {
  return (
    <div className="flex flex-col gap-3 px-4 py-4">
      <div className="flex items-center gap-3">
        <SkeletonBlock className="h-10 w-10 rounded-full" />
        <div className="flex flex-col gap-2">
          <SkeletonBlock className="h-3 w-16 rounded-full" />
          <SkeletonBlock className="h-2 w-11 rounded-full" />
        </div>
      </div>
      <SkeletonBlock className="mt-1 h-4.5 w-30 rounded-full" />
      <SkeletonBlock className="h-3 w-44 rounded-full" />
      <SkeletonBlock className="h-7 w-20 rounded-full" />
      <div className="flex flex-col gap-6.5 rounded-[20px] bg-zinc-500/8 px-3 py-4">
        {["w-48", "w-40", "w-44"].map((width) => (
          <div key={width} className="flex justify-between">
            <SkeletonBlock className={`h-3 rounded-full ${width}`} />
            <SkeletonBlock className="h-3 w-15 rounded-full" />
          </div>
        ))}
      </div>
      <div className="flex gap-8 pt-1">
        <SkeletonBlock className="h-6 w-6 rounded-full" />
        <SkeletonBlock className="h-6 w-6 rounded-full" />
        <SkeletonBlock className="h-6 w-6 rounded-full" />
      </div>
      <SkeletonBlock className="h-2.5 w-38 rounded-full" />
      <SkeletonBlock className="h-2.5 w-30 rounded-full" />
    </div>
  );
}
