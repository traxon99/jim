import { useColors } from "@/lib/theme";
import { useWorkoutWatcher } from "@/lib/workout/use-workout-watcher";
import { NativeTabs } from "expo-router/native-tabs";

export default function TabsLayout() {
  const colors = useColors();
  useWorkoutWatcher();
  return (
    <NativeTabs tintColor={colors.accent}>
      <NativeTabs.Trigger name="(lift)">
        <NativeTabs.Trigger.Label>Lift</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="dumbbell.fill" />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="plan">
        <NativeTabs.Trigger.Label>Plan</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon
          sf={{ default: "list.clipboard", selected: "list.clipboard.fill" }}
        />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="history">
        <NativeTabs.Trigger.Label>History</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="clock.arrow.circlepath" />
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}
