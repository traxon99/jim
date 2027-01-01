import { useSession } from "@/lib/auth/session";
import { useLive } from "@/lib/db/use-live";
import type { ExerciseRow, SessionExerciseRow, SessionRow, SetRow } from "@/lib/rows";
import { useColors } from "@/lib/theme";
import { pickExercise } from "@/lib/workout/actions";
import { workoutStore } from "@/lib/workout/store";
import {
  buildExerciseUsage,
  exerciseDisplayName,
  filterExercises,
  preferOwnedExercises,
  resolveCurrentRows,
  searchExercises,
  sortExercisesByUsage,
  suggestExercisesFromStore,
} from "@jim/core";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useDeferredValue, useRef, useState } from "react";
import { ActivityIndicator, Alert, Pressable, SectionList, StyleSheet, Text } from "react-native";

/** Adds an exercise to the workout, or swaps one: most done first, a tap picks. */
export default function PickExercise() {
  const colors = useColors();
  const router = useRouter();
  const { account } = useSession();
  const userId = account?.id ?? "";
  const { sessionId, replacing } = useLocalSearchParams<{
    sessionId: string;
    replacing?: string;
  }>();
  const [query, setQuery] = useState("");
  const search = useDeferredValue(query);
  const picking = useRef(false);

  const catalog = useLive(
    ["exercises"],
    async (database) => {
      const store = workoutStore(database);
      const [exercises, items, sessions, sets, session] = await Promise.all([
        database.all<ExerciseRow>("exercises"),
        database.all<SessionExerciseRow>("sessionExercises"),
        database.all<SessionRow>("sessions"),
        database.all<SetRow>("sets"),
        store.get("sessions", sessionId),
      ]);
      const live = items.filter((item) => !item.deletedAt);
      const here = new Set(
        live.filter((item) => item.sessionId === sessionId).map((item) => item.exerciseId),
      );
      const startedAt = new Map(
        sessions.filter((row) => !row.deletedAt).map((row) => [row.id, row.startedAt]),
      );
      // One a routine queued but the lifter skipped wasn't done (issue #1029).
      const performed = new Set(
        resolveCurrentRows(sets)
          .filter((set) => !set.deletedAt)
          .map((set) => set.sessionExerciseId),
      );
      const usage = buildExerciseUsage(
        live.flatMap((item) => {
          const started = startedAt.get(item.sessionId);
          return started && performed.has(item.id)
            ? [{ exerciseId: item.exerciseId, sessionId: item.sessionId, startedAt: started }]
            : [];
        }),
      );
      const rows = sortExercisesByUsage(
        filterExercises(
          preferOwnedExercises(exercises, userId).filter((row) => !here.has(row.id)),
          {},
        ),
        usage,
        "frequency",
      );
      // A routine already says what to do; anything else gets ideas (issue #226).
      const suggested =
        session && !session.routineId && !replacing
          ? new Set(await suggestExercisesFromStore(store, userId, [...here]))
          : new Set<string>();
      return { rows, suggested };
    },
    sessionId,
  );

  function pick(exerciseId: string) {
    if (picking.current) return;
    picking.current = true;
    pickExercise({ userId, sessionId, exerciseId, replacing })
      .then(() => router.back())
      .catch((error: unknown) => {
        console.error("[workout] pick failed:", error);
        picking.current = false;
        Alert.alert("Couldn’t add that. Try again.");
      });
  }

  const matches = catalog && searchExercises(catalog.rows, search);
  const suggested =
    catalog && !search.trim() ? catalog.rows.filter((row) => catalog.suggested.has(row.id)) : [];
  const sections = [
    ...(suggested.length > 0 ? [{ title: "Suggested", data: suggested }] : []),
    { title: suggested.length > 0 ? "All" : "", data: matches ?? [] },
  ];

  return (
    <>
      <Stack.Screen
        options={{
          title: replacing ? "Replace exercise" : "Add exercise",
          headerSearchBarOptions: {
            autoCapitalize: "none",
            hideWhenScrolling: false,
            placeholder: "Search",
            onChangeText: (event) => setQuery(event.nativeEvent.text),
            onCancelButtonPress: () => setQuery(""),
          },
        }}
      />
      <SectionList
        contentInsetAdjustmentBehavior="automatic"
        initialNumToRender={20}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        keyExtractor={(exercise) => exercise.id}
        ListEmptyComponent={
          matches ? (
            <Text style={[styles.empty, { color: colors.muted }]}>No exercises found</Text>
          ) : (
            <ActivityIndicator accessibilityLabel="Loading" style={styles.empty} />
          )
        }
        renderItem={({ item }) => (
          <Pressable
            accessibilityRole="button"
            onPress={() => pick(item.id)}
            style={({ pressed }) => [
              styles.row,
              { borderColor: colors.separator, backgroundColor: pressed ? colors.fill : undefined },
            ]}
          >
            <Text style={{ color: colors.foreground, fontSize: 17 }}>
              {exerciseDisplayName(item)}
            </Text>
            <Text style={{ color: colors.muted, fontSize: 14, textTransform: "capitalize" }}>
              {[item.primaryMuscles[0], item.equipment].filter(Boolean).join(" · ")}
            </Text>
          </Pressable>
        )}
        renderSectionHeader={({ section }) =>
          section.title ? (
            <Text accessibilityRole="header" style={[styles.section, { color: colors.foreground }]}>
              {section.title}
            </Text>
          ) : null
        }
        sections={matches?.length === 0 ? [] : sections}
        stickySectionHeadersEnabled={false}
        style={{ backgroundColor: colors.background }}
      />
    </>
  );
}

const styles = StyleSheet.create({
  row: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 2,
    justifyContent: "center",
    marginLeft: 16,
    minHeight: 60,
    paddingRight: 16,
    paddingVertical: 10,
  },
  section: { fontSize: 20, fontWeight: "700", paddingHorizontal: 16, paddingTop: 20 },
  empty: { fontSize: 17, marginTop: 80, textAlign: "center" },
});
