import { useColors } from "@/lib/theme";
import { ActivityIndicator, Pressable, StyleSheet, Text } from "react-native";

/** A page's full-width action. A capsule, since it sits on the page itself (docs/DESIGN.md §2). */
export function Button({
  label,
  onPress,
  busy = false,
  tone = "accent",
}: {
  label: string;
  onPress: () => void;
  busy?: boolean;
  /** One accent button to a screen; the rest are quiet. */
  tone?: "accent" | "quiet" | "danger";
}) {
  const colors = useColors();
  const color = {
    accent: colors.accentForeground,
    quiet: colors.foreground,
    danger: colors.danger,
  }[tone];
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ busy, disabled: busy }}
      disabled={busy}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        {
          backgroundColor:
            tone === "accent" ? colors.accent : tone === "quiet" ? colors.fill : "transparent",
          transform: [{ scale: pressed ? 0.97 : 1 }],
        },
      ]}
    >
      {busy ? (
        <ActivityIndicator color={color} />
      ) : (
        <Text style={[styles.label, { color }]}>{label}</Text>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    minHeight: 50,
    borderRadius: 25,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 20,
  },
  label: { fontSize: 17, fontWeight: "600" },
});
