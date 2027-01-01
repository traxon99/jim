import { Icon } from "@/components/icon";
import { useColors } from "@/lib/theme";
import { Pressable, StyleSheet } from "react-native";

/** The ✓ at the end of a row: solid once logged, ringed on the row to log next. */
export function LogButton({
  label,
  state,
  disabled = false,
  onPress,
}: {
  label: string;
  state: "logged" | "next" | "later";
  disabled?: boolean;
  onPress: () => void;
}) {
  const colors = useColors();
  const logged = state === "logged";
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ disabled, selected: logged }}
      disabled={disabled}
      hitSlop={4}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        {
          backgroundColor: logged ? colors.done : colors.fill,
          borderColor: state === "next" ? colors.accent : "transparent",
          opacity: disabled ? 0.4 : 1,
          transform: [{ scale: pressed ? 0.97 : 1 }],
        },
      ]}
    >
      <Icon
        name="checkmark"
        color={logged ? colors.doneForeground : state === "next" ? colors.foreground : colors.muted}
      />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 2,
    alignItems: "center",
    justifyContent: "center",
  },
});
