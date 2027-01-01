import { RADIUS, useColors } from "@/lib/theme";
import { StyleSheet, TextInput } from "react-native";

/**
 * A number to log. The text stays the field's own while it's typed in: state
 * fed back through `value` can drop keys mid-render. Give it a new `key` to
 * change what it holds.
 */
export function NumberField({
  label,
  initial = "",
  placeholder,
  decimal = false,
  outline = "none",
  onChange,
  onLeave,
}: {
  label: string;
  initial?: string;
  placeholder?: string;
  decimal?: boolean;
  /** Dashed for a number PRP suggests, solid for one it needs. */
  outline?: "none" | "suggested" | "needed";
  onChange?: (text: string) => void;
  /** The field lost focus. */
  onLeave?: () => void;
}) {
  const colors = useColors();
  return (
    <TextInput
      accessibilityLabel={label}
      accessibilityHint={placeholder ? `Suggested ${placeholder}` : undefined}
      defaultValue={initial}
      keyboardType={decimal ? "decimal-pad" : "number-pad"}
      maxLength={7}
      onChangeText={onChange}
      onEndEditing={onLeave}
      placeholder={placeholder}
      placeholderTextColor={colors.muted}
      selectTextOnFocus
      style={[
        styles.field,
        { backgroundColor: colors.fill, color: colors.foreground },
        // A range ("10–14") is wider than one number.
        !initial && placeholder?.includes("–") && styles.range,
        outline !== "none" && {
          borderColor: outline === "needed" ? colors.accent : colors.muted,
          borderStyle: outline === "suggested" ? "dashed" : "solid",
          borderWidth: 1,
        },
      ]}
    />
  );
}

const styles = StyleSheet.create({
  field: {
    alignSelf: "stretch",
    minHeight: 44,
    borderRadius: RADIUS.control,
    fontSize: 17,
    fontWeight: "600",
    fontVariant: ["tabular-nums"],
    paddingHorizontal: 4,
    textAlign: "center",
  },
  range: { fontSize: 15 },
});
