import { Icon } from "@/components/icon";
import { type MenuItem, showMenu } from "@/lib/menu";
import { RADIUS, useColors } from "@/lib/theme";
import type { ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

/** The card every exercise in a workout sits in: its name, what's worth knowing, its sets. */
export function ExerciseFrame({
  name,
  badge,
  tag,
  menu,
  children,
}: {
  name: string;
  /** "A1", its place in a superset. */
  badge?: string | null;
  /** PRP's or a rule's call. */
  tag?: { text: string; label: string } | null;
  menu: readonly MenuItem[];
  children: ReactNode;
}) {
  const colors = useColors();
  return (
    <View style={[styles.card, { backgroundColor: colors.surface }]}>
      <View style={styles.header}>
        {badge && (
          <Text style={[styles.badge, { backgroundColor: colors.fill, color: colors.foreground }]}>
            {badge}
          </Text>
        )}
        <Text accessibilityRole="header" style={[styles.name, { color: colors.foreground }]}>
          {name}
        </Text>
        {tag && (
          <Text
            accessibilityLabel={tag.label}
            style={[styles.tag, { borderColor: colors.separator, color: colors.muted }]}
          >
            {tag.text}
          </Text>
        )}
        <Pressable
          accessibilityLabel={`${name} options`}
          accessibilityRole="button"
          hitSlop={8}
          onPress={() => showMenu(name, menu)}
          style={styles.more}
        >
          <Icon name="ellipsis" color={colors.muted} />
        </Pressable>
      </View>
      {children}
    </View>
  );
}

export function Meta({ children, strong = false }: { children: ReactNode; strong?: boolean }) {
  const colors = useColors();
  return (
    <Text
      style={[
        styles.meta,
        { color: strong ? colors.foreground : colors.muted, fontWeight: strong ? "500" : "400" },
      ]}
    >
      {children}
    </Text>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: RADIUS.card, padding: 16, gap: 8 },
  header: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 32 },
  name: { flex: 1, fontSize: 20, fontWeight: "700", letterSpacing: -0.4 },
  badge: {
    borderRadius: 8,
    fontSize: 13,
    fontWeight: "700",
    overflow: "hidden",
    paddingHorizontal: 7,
    paddingVertical: 3,
  },
  tag: {
    borderRadius: 10,
    borderWidth: 1,
    fontSize: 12,
    fontWeight: "600",
    overflow: "hidden",
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  more: { width: 32, height: 32, alignItems: "center", justifyContent: "center" },
  meta: { fontSize: 14, fontVariant: ["tabular-nums"], lineHeight: 19 },
});
