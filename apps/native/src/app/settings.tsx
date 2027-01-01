import { Button } from "@/components/button";
import { SyncRow } from "@/components/sync-row";
import { APP_VERSION } from "@/lib/app-version";
import { useSession } from "@/lib/auth/session";
import { env } from "@/lib/env";
import { flushBeforeSignOut } from "@/lib/sync";
import { RADIUS, useColors } from "@/lib/theme";
import { useState } from "react";
import { Alert, Linking, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

export default function SettingsScreen() {
  const colors = useColors();
  const { account, signOut } = useSession();
  const [busy, setBusy] = useState(false);

  async function leave() {
    setBusy(true);
    // A count that can't be taken is treated as something to lose.
    const unsynced = await flushBeforeSignOut().catch(() => 1);
    if (unsynced > 0) {
      setBusy(false);
      Alert.alert(
        `${unsynced} unsynced ${unsynced === 1 ? "change" : "changes"}`,
        "Signing out now deletes what hasn’t synced.",
        [
          { text: "Cancel", style: "cancel" },
          { text: "Sign out", style: "destructive", onPress: () => void signOut() },
        ],
      );
      return;
    }
    await signOut();
  }

  return (
    <ScrollView
      contentContainerStyle={styles.content}
      contentInsetAdjustmentBehavior="automatic"
      style={{ backgroundColor: colors.background }}
    >
      <View style={[styles.card, { backgroundColor: colors.surface }]}>
        <Text style={{ color: colors.muted, fontSize: 13 }}>Account</Text>
        <Text selectable style={{ color: colors.foreground, fontSize: 17 }}>
          {account?.email}
        </Text>
      </View>
      <SyncRow />
      <Pressable
        accessibilityRole="link"
        onPress={() => void Linking.openURL(`${env.jimUrl}/privacy`)}
        style={({ pressed }) => [
          styles.card,
          { backgroundColor: colors.surface, opacity: pressed ? 0.6 : 1 },
        ]}
      >
        <Text style={{ color: colors.foreground, fontSize: 17 }}>Privacy policy</Text>
      </Pressable>
      <Button label="Sign out" busy={busy} onPress={leave} />
      <Text selectable style={{ color: colors.muted, fontSize: 13, textAlign: "center" }}>
        Jim {APP_VERSION}
      </Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, gap: 16 },
  card: { borderRadius: RADIUS.card, padding: 16, gap: 4 },
});
