import { WindowPrPlate, windowPrLabel } from "@/components/workout/pr-badge";
import type { WindowPr } from "@jim/core";

const SHORT_DATE: Intl.DateTimeFormatOptions = { month: "short", day: "numeric" };

/** "209" for an e1RM (whole units, like the summary's), "15 reps" for a bodyweight rep count. */
export function windowPrValue(value: number, kind: WindowPr["kind"]): string {
  const rounded = Math.round(value);
  return kind === "reps_at_weight" ? `${rounded} reps` : rounded.toLocaleString();
}

/**
 * The lift card's note after a set earns a 30/60/90 day PR (issue #1038): the
 * window's plate, the set's e1RM (or reps) and the all-time PR still ahead.
 */
export function WindowPrCapsule({ pr, units }: { pr: WindowPr; units: "lb" | "kg" }) {
  const best = windowPrValue(pr.allTimeBest, pr.kind);
  return (
    <output className="flex items-center gap-2.5 rounded-control bg-amber-400/15 px-3 py-2 dark:bg-amber-400/12">
      <WindowPrPlate days={pr.days} size="lg" />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold">{windowPrLabel(pr.days)}</p>
        <p className="truncate text-[13px] text-zinc-500 tabular-nums">
          All-time {best}
          {pr.kind === "1rm" ? ` ${units}` : ""} ·{" "}
          {pr.allTimeBestAt.toLocaleDateString(undefined, SHORT_DATE)}
        </p>
      </div>
      <span className="shrink-0 text-[17px] font-bold tabular-nums">
        {windowPrValue(pr.value, pr.kind)}
      </span>
    </output>
  );
}
