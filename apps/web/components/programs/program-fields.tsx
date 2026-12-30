"use client";

import { ChevronDown } from "@/components/icons/solar";
import { CalendarDays, LayoutList } from "@/components/icons/solar";
import { SECTION_LABEL } from "@/components/page-header";
import { SETTINGS_ROW } from "@/components/profile/settings-rows";
import { SEGMENTED_TRACK_BASE, segmentClass } from "@/components/routines/plan-nav";
import { DPR_GOALS, DPR_GOAL_LABELS, type DprGoal, PROGRAM_DURATION_OPTIONS } from "@jim/core";
import type { ProgramMode } from "@jim/core";
import type { ReactNode } from "react";

/** A program's name as the screen's title, typed in place (#1023). */
export const PROGRAM_NAME_INPUT =
  "min-h-11 w-full min-w-0 rounded-control bg-transparent px-1 text-[34px]! leading-[1.1] font-bold tracking-[-0.028em] text-ellipsis outline-none placeholder:text-zinc-400 dark:placeholder:text-zinc-600";

export const PROGRAM_NOTES_INPUT =
  "block w-full min-w-0 resize-none bg-transparent text-base outline-none [field-sizing:content]";

const MODES = [
  { value: "weekly", label: "Weekly", icon: CalendarDays },
  { value: "sequence", label: "In order", icon: LayoutList },
] as const;

export function ModePicker({
  value,
  onChange,
}: {
  value: ProgramMode;
  onChange: (mode: ProgramMode) => void;
}) {
  return (
    <fieldset className={`${SEGMENTED_TRACK_BASE} grid-cols-2`}>
      <legend className="sr-only">Schedule</legend>
      {MODES.map(({ value: mode, label, icon: Icon }) => (
        <button
          key={mode}
          type="button"
          aria-pressed={value === mode}
          onClick={() => {
            if (value !== mode) onChange(mode);
          }}
          className={`gap-1.5 ${segmentClass(value === mode)}`}
        >
          <Icon className="h-[18px] w-[18px]" strokeWidth={1.75} aria-hidden="true" />
          {label}
        </button>
      ))}
    </fieldset>
  );
}

/** How many weeks the program runs; null is open-ended. */
export function WeeksPicker({
  value,
  onChange,
}: {
  value: number | null;
  onChange: (weeks: number | null) => void;
}) {
  // A length set before these options existed (or by Claude) stays selectable.
  const lengths = [...new Set([...PROGRAM_DURATION_OPTIONS, ...(value ? [value] : [])])].sort(
    (a, b) => a - b,
  );
  return (
    <section className="flex flex-col gap-2">
      <p aria-hidden="true" className={`px-1 ${SECTION_LABEL}`}>
        Weeks
      </p>
      <fieldset
        className={`${SEGMENTED_TRACK_BASE} overflow-x-auto`}
        style={{
          gridTemplateColumns: `minmax(52px, 1.4fr) repeat(${lengths.length}, minmax(44px, 1fr))`,
        }}
      >
        <legend className="sr-only">Weeks</legend>
        {[null, ...lengths].map((weeks) => (
          <button
            key={weeks ?? "open"}
            type="button"
            aria-pressed={value === weeks}
            aria-label={weeks === null ? "Open, no set length" : `${weeks} weeks`}
            onClick={() => onChange(weeks)}
            className={`tabular-nums ${segmentClass(value === weeks)}`}
          >
            {weeks ?? "Open"}
          </button>
        ))}
      </fieldset>
    </section>
  );
}

/** A settings row whose value is a dropdown. */
export function SelectRow({
  label,
  ariaLabel = label,
  value,
  onChange,
  className = "",
  children,
}: {
  label: string;
  ariaLabel?: string;
  value: string;
  onChange: (value: string) => void;
  className?: string;
  children: ReactNode;
}) {
  return (
    <label className={`${SETTINGS_ROW} ${className}`}>
      <span className="shrink-0">{label}</span>
      <span className="relative flex min-w-0 flex-1 justify-end">
        <select
          aria-label={ariaLabel}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          className="min-h-11 w-full min-w-0 appearance-none truncate bg-transparent pr-6 text-right text-base text-zinc-500 [text-align-last:right] dark:bg-transparent dark:text-zinc-400"
        >
          {children}
        </select>
        <ChevronDown
          className="pointer-events-none absolute top-1/2 right-0 h-[18px] w-[18px] -translate-y-1/2 text-zinc-400"
          strokeWidth={1.75}
          aria-hidden="true"
        />
      </span>
    </label>
  );
}

export function GoalRow({
  value,
  onChange,
}: {
  value: DprGoal;
  onChange: (goal: DprGoal) => void;
}) {
  return (
    <SelectRow label="PRP goal" value={value} onChange={(goal) => onChange(goal as DprGoal)}>
      {DPR_GOALS.map((goal) => (
        <option key={goal} value={goal}>
          {DPR_GOAL_LABELS[goal]}
        </option>
      ))}
    </SelectRow>
  );
}
