import type { ExerciseAction } from "@/components/exercise-actions-menu";
import { Pin, Zap } from "@/components/icons/solar";
import type { SettingsRow } from "@/lib/db/schema";
import type { DprContext } from "@/lib/dpr/calls";
import { changeRotation, liftRotationState } from "@/lib/dpr/rotation";
import { showsPrpRotation } from "@/lib/settings";

/**
 * The exercise ⋯ menu's PRP entry (Advanced, issue #911): pin a focused lift
 * so it's always pushed, or hold it (skip it) for this week. Empty for a lift
 * PRP isn't rotating: not focused, a novice, or Simple mode.
 */
export function prpRotationActions(
  context: DprContext | null,
  settings: SettingsRow,
  exerciseId: string,
): ExerciseAction[] {
  if (!context || !showsPrpRotation(settings) || !context.rotation?.rotating) return [];
  const state = liftRotationState(context, settings.dprRotation, exerciseId);
  if (!state) return [];
  const week = context.rotation.week;
  const apply = (change: Parameters<typeof changeRotation>[1]) =>
    void changeRotation(settings.dprRotation, change, week);
  return [
    {
      label: "PRP Rotation",
      icon: Zap,
      submenu: [
        {
          label: state.pinned ? "Unpin" : "Pin",
          icon: Pin,
          onSelect: () => apply(state.pinned ? { unpin: exerciseId } : { pin: exerciseId }),
        },
        {
          label: state.skipped ? "Push This Week" : "Hold This Week",
          icon: Zap,
          onSelect: () =>
            apply(state.skipped ? { unskip: exerciseId, week } : { skip: exerciseId, week }),
        },
      ],
    },
  ];
}
