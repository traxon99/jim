import { Button } from "@/components/button";
import type { SessionExerciseRow, SessionRow, SetRow } from "@/lib/rows";
import { RADIUS, useColors } from "@/lib/theme";
import { discardWorkout } from "@/lib/workout/actions";
import { saveOpenFields } from "@/lib/workout/open-fields";
import { type Workout, useWorkout } from "@/lib/workout/use-workout";
import { isFocusExerciseComplete, lastTimeLine } from "@jim/core";
import { useKeepAwake } from "expo-keep-awake";
import { Stack, useRouter } from "expo-router";
import { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  AppState,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
} from "react-native";
import { SafeAreaView } from "react-native-screens/experimental";
import { RestBar } from "./rest-bar";
import { attempt } from "./strength-card";
import { useWorkoutCards } from "./use-workout-cards";

const TIME = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });

const setsLine = (sets: readonly SetRow[]) =>
  lastTimeLine(
    sets
      .filter((set) => set.kind !== "warmup")
      .map((set) => ({ weight: set.weight == null ? null : Number(set.weight), reps: set.reps })),
  );

/** The workout in progress. It takes over the Lift tab until it's finished or cancelled. */
export function ActiveWorkout({ session }: { session: SessionRow }) {
  useKeepAwake();
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "background") attempt(saveOpenFields);
    });
    return () => subscription.remove();
  }, []);
  const colors = useColors();
  const workout = useWorkout(session);
  return (
    <>
      <Stack.Screen options={{ title: session.name ?? "Workout" }} />
      {/* Here from the first frame: iOS looks for the list its large title
          scrolls with when the screen appears, and only then. */}
      <ScrollView
        automaticallyAdjustKeyboardInsets
        contentContainerStyle={styles.content}
        contentInsetAdjustmentBehavior="automatic"
        keyboardDismissMode="interactive"
        keyboardShouldPersistTaps="handled"
        // React Native forgets the header when it clamps the offset for the
        // keyboard, so opening one would jump the page by the header's height.
        scrollToOverflowEnabled
        style={{ backgroundColor: colors.background }}
      >
        {workout ? (
          <Exercises session={session} workout={workout} />
        ) : (
          <ActivityIndicator accessibilityLabel="Loading" style={{ marginTop: 80 }} />
        )}
      </ScrollView>
      <SafeAreaView edges={{ bottom: true }} pointerEvents="box-none" style={styles.rest}>
        <RestBar sessionId={session.id} />
      </SafeAreaView>
    </>
  );
}

function Exercises({ session, workout }: { session: SessionRow; workout: Workout }) {
  const colors = useColors();
  const router = useRouter();
  // Finished exercises fold to one line (issue #854); these were reopened.
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  const { main, warmups, progress } = workout;
  const cards = useWorkoutCards({
    session,
    workout,
    onFinished: () => router.push({ pathname: "/summary/[id]", params: { id: session.id } }),
  });
  const { complete, ending, finish, labels, nameOf, setCount } = cards;
  const progressById = new Map(progress.map((entry) => [entry.id, entry]));

  function cancel() {
    Alert.alert(
      "Discard this workout?",
      setCount > 0 ? "Logged sets will not be saved." : undefined,
      [
        { text: "Keep going", style: "cancel" },
        {
          text: "Discard",
          style: "destructive",
          onPress: () => attempt(() => discardWorkout(session)),
        },
      ],
    );
  }

  function card(item: SessionExerciseRow) {
    const sets = workout.sets.get(item.id) ?? [];
    const entry = progressById.get(item.id);
    const folded =
      entry !== undefined &&
      isFocusExerciseComplete(entry) &&
      item.id !== workout.lastLoggedId &&
      !opened.has(item.id) &&
      !labels.has(item.id);
    if (folded) {
      return (
        <Pressable
          key={item.id}
          accessibilityHint="Opens its sets"
          accessibilityRole="button"
          onPress={() => setOpened((current) => new Set(current).add(item.id))}
          style={[styles.done, { backgroundColor: colors.doneWash }]}
        >
          <Text numberOfLines={1} style={[styles.doneName, { color: colors.foreground }]}>
            {nameOf(item)}
          </Text>
          <Text style={[styles.doneSets, { color: colors.muted }]}>
            {setsLine(sets) ?? `${sets.length} ${sets.length === 1 ? "set" : "sets"}`}
          </Text>
        </Pressable>
      );
    }
    return cards.card(item);
  }

  return (
    <>
      <Stack.Screen
        options={{
          unstable_headerRightItems: () => [
            ...(progress.length > 0
              ? [
                  {
                    type: "button" as const,
                    label: "Focus",
                    icon: { type: "sfSymbol" as const, name: "scope" as const },
                    onPress: () =>
                      router.push({ pathname: "/focus/[id]", params: { id: session.id } }),
                  },
                ]
              : []),
            // Nothing logged is nothing to finish, only to cancel (issue #156).
            ...(setCount > 0
              ? [
                  {
                    type: "button" as const,
                    label: "Finish",
                    variant: "done" as const,
                    tintColor: colors.accent,
                    disabled: ending,
                    onPress: finish,
                  },
                ]
              : []),
          ],
        }}
      />
      <Text style={[styles.started, { color: colors.muted }]}>
        Started {TIME.format(session.startedAt)}
      </Text>
      {warmups.length > 0 && (
        <>
          <Text accessibilityRole="header" style={[styles.section, { color: colors.foreground }]}>
            Warm-up
          </Text>
          {warmups.map(card)}
          {main.length > 0 && (
            <Text accessibilityRole="header" style={[styles.section, { color: colors.foreground }]}>
              Workout
            </Text>
          )}
        </>
      )}
      {main.map(card)}
      {complete && <Button label="Finish workout" busy={ending} onPress={finish} />}
      <Button
        label="Add exercise"
        tone="quiet"
        onPress={() =>
          router.push({ pathname: "/pick-exercise", params: { sessionId: session.id } })
        }
      />
      <Button label="Cancel workout" tone="danger" onPress={cancel} />
    </>
  );
}

const styles = StyleSheet.create({
  rest: { position: "absolute", left: 16, right: 16, bottom: 0 },
  // Clears the rest bar, so the last row can always be reached.
  content: { paddingHorizontal: 16, paddingBottom: 96, gap: 12 },
  started: { fontSize: 15, fontVariant: ["tabular-nums"], paddingHorizontal: 4 },
  section: { fontSize: 20, fontWeight: "700", paddingHorizontal: 4, paddingTop: 8 },
  // The name keeps its own line: beside the sets, a long one is cut to a word.
  done: { borderRadius: RADIUS.row, gap: 2, paddingHorizontal: 16, paddingVertical: 10 },
  doneName: { fontSize: 17, fontWeight: "600" },
  doneSets: { fontSize: 15, fontVariant: ["tabular-nums"] },
});
