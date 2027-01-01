import { META_TOPIC } from "@/lib/db";
import { useLive } from "@/lib/db/use-live";
import { syncNow, syncStatus } from "@/lib/sync";
import { RADIUS, useColors } from "@/lib/theme";
import { type ReactElement, useState, useSyncExternalStore } from "react";
import {
  ActivityIndicator,
  RefreshControl,
  SectionList,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { Button } from "./button";
import { SyncRow } from "./sync-row";

export interface ListSection<T> {
  key: string;
  title: string;
  detail?: string;
  data: T[];
}

/** A tab's main list: titled sections of cards, pulled down to sync. */
export function ListScreen<T extends { id: string }>({
  sections,
  empty,
  renderCard,
}: {
  /** Undefined while the store is still being read. */
  sections: ListSection<T>[] | undefined;
  empty: string;
  renderCard: (item: T) => ReactElement;
}) {
  const colors = useColors();
  const [refreshing, setRefreshing] = useState(false);
  const cursor = useLive([META_TOPIC], async (store) => (await store.getMeta()).cursor);
  const status = useSyncExternalStore(syncStatus.subscribe, syncStatus.get);
  // Empty before the first pull lands isn't an empty account.
  const neverPulled = cursor === undefined || cursor === 0;
  const failed = status.kind === "offline" || status.kind === "error";

  async function refresh() {
    setRefreshing(true);
    await syncNow();
    setRefreshing(false);
  }

  let placeholder = <Text style={[styles.empty, { color: colors.muted }]}>{empty}</Text>;
  if (sections === undefined || (neverPulled && !failed)) {
    placeholder = <ActivityIndicator accessibilityLabel="Loading" style={styles.empty} />;
  } else if (neverPulled) {
    placeholder = (
      <View style={styles.failed}>
        <Text style={{ color: colors.muted, fontSize: 17 }}>Can’t reach Jim</Text>
        <Button label="Try again" busy={refreshing} onPress={refresh} />
      </View>
    );
  }

  return (
    <SectionList
      contentContainerStyle={styles.content}
      contentInsetAdjustmentBehavior="automatic"
      keyExtractor={(item) => item.id}
      ListEmptyComponent={placeholder}
      ListHeaderComponent={SyncRow}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}
      renderItem={({ item }) => (
        <View style={[styles.card, { backgroundColor: colors.surface }]}>{renderCard(item)}</View>
      )}
      renderSectionHeader={({ section }) => (
        <View style={styles.header}>
          <Text accessibilityRole="header" style={[styles.title, { color: colors.foreground }]}>
            {section.title}
          </Text>
          {section.detail && (
            <Text style={[styles.detail, { color: colors.muted }]}>{section.detail}</Text>
          )}
        </View>
      )}
      sections={sections ?? []}
      stickySectionHeadersEnabled={false}
      style={{ backgroundColor: colors.background }}
    />
  );
}

export function CardText({ title, detail }: { title: string; detail: string }) {
  const colors = useColors();
  return (
    <View accessible style={{ gap: 4 }}>
      <Text style={{ color: colors.foreground, fontSize: 17, fontWeight: "600" }}>{title}</Text>
      <Text style={{ color: colors.muted, fontSize: 15, fontVariant: ["tabular-nums"] }}>
        {detail}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: 16, paddingBottom: 24 },
  header: { paddingHorizontal: 4, paddingTop: 20, paddingBottom: 8, gap: 2 },
  title: { fontSize: 20, fontWeight: "700" },
  detail: { fontSize: 13, fontVariant: ["tabular-nums"] },
  card: { borderRadius: RADIUS.card, padding: 16, marginBottom: 8 },
  failed: { marginTop: 80, alignItems: "center", gap: 16 },
  empty: { marginTop: 80, textAlign: "center", fontSize: 17 },
});
