"use client";

import { DPR_GOALS, DPR_GOAL_LABELS, type DprGoal } from "@jim/core";

/**
 * The program's PRP goal (issue #907): Strength, Size or Both. A plain
 * segmented row, shown in Simple mode too.
 */
export function GoalPicker({
  value,
  onChange,
  disabled = false,
}: {
  value: DprGoal;
  onChange: (goal: DprGoal) => void;
  disabled?: boolean;
}) {
  return (
    <fieldset className="grid grid-cols-3 gap-2">
      <legend className="sr-only">PRP goal</legend>
      {DPR_GOALS.map((goal) => (
        <button
          key={goal}
          type="button"
          disabled={disabled}
          aria-pressed={value === goal}
          onClick={() => onChange(goal)}
          className={`min-h-11 min-w-0 truncate rounded-lg border px-2 text-base font-medium disabled:opacity-50 ${
            value === goal ? "border-accent" : "border-zinc-300 dark:border-zinc-700"
          }`}
        >
          {DPR_GOAL_LABELS[goal]}
        </button>
      ))}
    </fieldset>
  );
}
