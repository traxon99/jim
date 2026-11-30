import { SettingsSubPage } from "@/components/profile/settings-sub-page";
import { WorkoutSection } from "@/components/profile/workout-section";

/** Settings → Workout (issue #650): units, rest and idle workouts. Body stats moved to Bodyweight (#893). */
export default function WorkoutSettingsPage() {
  return (
    <SettingsSubPage title="Workout">
      <WorkoutSection />
    </SettingsSubPage>
  );
}
