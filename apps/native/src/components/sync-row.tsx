import { useLive } from "@/lib/db/use-live";
import { syncNow, syncStatus } from "@/lib/sync";
import { useColors } from "@/lib/theme";
import { MAX_PUSH_FAILURES, syncIndicator } from "@jim/core";
import { useRouter } from "expo-router";
import { useSyncExternalStore } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

/** What hasn't reached the server, and why. Nothing at all once everything has. */
export function SyncRow() {
  const colors = useColors();
  const router = useRouter();
  const status = useSyncExternalStore(syncStatus.subscribe, syncStatus.get);
  const queued = useLive(
    ["outbox"],
    async (store) => (await store.countOutbox(MAX_PUSH_FAILURES)).queued,
  );
  const indicator = syncIndicator(status, queued ?? 0, true);
  if (!indicator) return null;

  const alert = indicator.tone === "alert";
  const color = alert ? colors.danger : colors.muted;
  return (
    <View accessibilityLiveRegion="polite" style={styles.row}>
      <Text style={{ color, fontSize: 13 }}>{indicator.text}</Text>
      {alert && (
        <Pressable
          accessibilityRole="button"
          hitSlop={12}
          onPress={() =>
            indicator.action === "sign-in" ? router.push("/sign-in-again") : void syncNow()
          }
        >
          <Text style={[styles.action, { color }]}>
            {indicator.action === "sign-in" ? "Sign in" : "Retry"}
          </Text>
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingVertical: 8,
  },
  action: { fontSize: 13, fontWeight: "600", textDecorationLine: "underline" },
});
