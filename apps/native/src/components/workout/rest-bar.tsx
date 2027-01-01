import { useColors } from "@/lib/theme";
import { restTimer, useRestRemaining } from "@/lib/workout/rest";
import { formatClock } from "@jim/core";
import { Pressable, StyleSheet, Text, View } from "react-native";

const ADJUST_SECONDS = 15;

/** The rest counting down, at the bottom of the workout or of Focus view. */
export function RestBar({ sessionId }: { sessionId: string }) {
  const colors = useColors();
  const remaining = useRestRemaining(sessionId);
  if (remaining === null) return null;

  const action = (label: string, spoken: string, onPress: () => void) => (
    <Pressable
      accessibilityLabel={spoken}
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.action, { transform: [{ scale: pressed ? 0.97 : 1 }] }]}
    >
      <Text style={[styles.actionText, { color: colors.accentForeground }]}>{label}</Text>
    </Pressable>
  );

  return (
    <View style={[styles.bar, { backgroundColor: colors.accent }]}>
      {action("−15", "15 seconds less", () => restTimer.adjust(-ADJUST_SECONDS))}
      <Text
        accessibilityLabel={`Rest, ${formatClock(remaining)} left`}
        accessibilityRole="timer"
        style={[styles.clock, { color: colors.accentForeground }]}
      >
        {formatClock(remaining)}
      </Text>
      {action("+15", "15 seconds more", () => restTimer.adjust(ADJUST_SECONDS))}
      {action("Skip", "Skip rest", () => restTimer.skip())}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    alignItems: "center",
    borderRadius: 28,
    flexDirection: "row",
    height: 56,
    marginBottom: 12,
    paddingHorizontal: 8,
  },
  action: { minWidth: 56, height: 44, alignItems: "center", justifyContent: "center" },
  actionText: { fontSize: 17, fontWeight: "600", fontVariant: ["tabular-nums"] },
  clock: {
    flex: 1,
    fontSize: 24,
    fontWeight: "700",
    fontVariant: ["tabular-nums"],
    textAlign: "center",
  },
});
