import { DPR_CALL_MARKS, type DprCall } from "@jim/core";

export {
  type DprContext,
  type DprCallInfo,
  type DprGoalLine,
  type DprBlockProgress,
  buildDprContext,
  dprVolumeSets,
  dprUserSettings,
  dprCallFor,
  dprHeld,
  dprCallsForRoutine,
  dprVolumeLine,
  dprWhyLine,
  dprTargetLine,
  dprCalibrationLine,
  dprCalibrationOrdinal,
  dprWeightPlaceholder,
  formatRepRange,
  dprRepsPlaceholder,
  dprRepsFallback,
  needsRpeNudge,
  dprLiftGoal,
  dprGoalLine,
  dprBlockProgress,
  dprPlainWhy,
  liftGoal,
  dprCallCounts,
  dprCallSummary,
  formatLogEntry,
} from "@jim/core";

export interface DprBadge {
  /** The call's word mark, shown with its arrow: "UP ↑", "STAY →" (`CallMark`). */
  word: string;
  /** The arrow alone, for plain-text lines like the decision log. */
  symbol: string;
  label: string;
  /** Tailwind classes for the pill. */
  className: string;
  /** Tailwind text color for the word mark on its own. */
  textClassName: string;
  /**
   * Tailwind border color for what PRP suggested (issue #712): the dashed
   * outline on the exercise card and on the weight and reps boxes it prefills.
   */
  borderClassName: string;
  /** Tailwind fill and ring for the PRP popover's "Today" tile. */
  softClassName: string;
}

const BADGES: Record<DprCall, DprBadge> = {
  increase: {
    ...DPR_CALL_MARKS.increase,
    className: "border-green-600 text-green-700 dark:border-green-500 dark:text-green-400",
    textClassName: "text-green-700 dark:text-green-400",
    borderClassName: "border-green-600 dark:border-green-500",
    softClassName: "bg-green-500/10 ring-green-600/40 dark:bg-green-500/15 dark:ring-green-500/45",
  },
  hold: {
    ...DPR_CALL_MARKS.hold,
    className: "border-zinc-400 text-zinc-600 dark:border-zinc-600 dark:text-zinc-400",
    textClassName: "text-zinc-600 dark:text-zinc-400",
    borderClassName: "border-zinc-500 dark:border-zinc-400",
    softClassName: "bg-zinc-500/10 ring-zinc-500/30 dark:bg-zinc-400/15 dark:ring-zinc-400/35",
  },
  deload: {
    ...DPR_CALL_MARKS.deload,
    className: "border-orange-600 text-orange-700 dark:border-orange-500 dark:text-orange-400",
    textClassName: "text-orange-700 dark:text-orange-400",
    borderClassName: "border-orange-600 dark:border-orange-500",
    softClassName:
      "bg-orange-500/10 ring-orange-600/40 dark:bg-orange-500/15 dark:ring-orange-500/45",
  },
  reenter: {
    ...DPR_CALL_MARKS.reenter,
    className: "border-orange-600 text-orange-700 dark:border-orange-500 dark:text-orange-400",
    textClassName: "text-orange-700 dark:text-orange-400",
    borderClassName: "border-orange-600 dark:border-orange-500",
    softClassName:
      "bg-orange-500/10 ring-orange-600/40 dark:bg-orange-500/15 dark:ring-orange-500/45",
  },
  light: {
    ...DPR_CALL_MARKS.light,
    className: "border-sky-600 text-sky-700 dark:border-sky-500 dark:text-sky-400",
    textClassName: "text-sky-700 dark:text-sky-400",
    borderClassName: "border-sky-600 dark:border-sky-500",
    softClassName: "bg-sky-500/10 ring-sky-600/40 dark:bg-sky-500/15 dark:ring-sky-500/45",
  },
  insufficient: {
    ...DPR_CALL_MARKS.insufficient,
    className: "border-zinc-400 text-zinc-500 dark:border-zinc-600 dark:text-zinc-500",
    textClassName: "text-zinc-500 dark:text-zinc-500",
    borderClassName: "border-zinc-500 dark:border-zinc-400",
    softClassName: "bg-zinc-500/10 ring-zinc-500/30 dark:bg-zinc-400/15 dark:ring-zinc-400/35",
  },
};

export function dprBadge(call: DprCall): DprBadge {
  return BADGES[call];
}
