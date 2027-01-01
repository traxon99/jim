import { Button } from "@/components/button";
import { Icon } from "@/components/icon";
import type { SessionRow } from "@/lib/rows";
import { RADIUS, useColors } from "@/lib/theme";
import { type Workout, useWorkout } from "@/lib/workout/use-workout";
import { isFocusExerciseComplete, resolveFocusedExerciseIndex } from "@jim/core";
import { Stack, useRouter } from "expo-router";
import { useHeaderHeight } from "expo-router/react-navigation";
import { useEffect, useRef, useState } from "react";
import {
  Pressable,
  ScrollView,
  type ScrollViewInstance,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { RestBar } from "./rest-bar";
import { useWorkoutCards } from "./use-workout-cards";

/** One exercise at a time (issue #144), over the tab bar until it's closed. */
export function FocusView({ session }: { session: SessionRow }) {
  const colors = useColors();
  const workout = useWorkout(session);
  return (
    <View style={[styles.screen, { backgroundColor: colors.background }]}>
      <Stack.Screen options={{ title: session.name ?? "Workout" }} />
      {workout && <Focused session={session} workout={workout} />}
    </View>
  );
}

function Focused({ session, workout }: { session: SessionRow; workout: Workout }) {
  const colors = useColors();
  const router = useRouter();
  const headerHeight = useHeaderHeight();
  const insets = useSafeAreaInsets();
  const scroller = useRef<ScrollViewInstance>(null);
  const strip = useRef<ScrollViewInstance>(null);
  const [stripWidth, setStripWidth] = useState(0);
  const { progress } = workout;
  const items = [...workout.warmups, ...workout.main];
  // The exercise, not its place: one added or removed elsewhere moves places.
  const [at, setAt] = useState(() => {
    const index = resolveFocusedExerciseIndex(progress);
    return { id: items[index]?.id, index };
  });
  // Cards stay once opened, so a number typed but not logged survives a look ahead.
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  const finished = useRef(false);

  const found = items.findIndex((item) => item.id === at.id);
  const index = found === -1 ? Math.min(at.index, items.length - 1) : found;
  const current = items[index];
  const entry = progress[index];

  function go(to: number) {
    const item = items[to];
    if (!item || to === index) return;
    if (current) setOpened((ids) => new Set(ids).add(current.id));
    setAt({ id: item.id, index: to });
    // Each exercise starts at its top, not where the last one was left (#677).
    // The top is a header's height above 0: the page scrolls under it.
    scroller.current?.scrollTo({ y: -headerHeight, animated: false });
  }

  const { card, complete, ending, finish, nameOf, setCount } = useWorkoutCards({
    session,
    workout,
    onFinished: () => {
      finished.current = true;
      router.replace({ pathname: "/summary/[id]", params: { id: session.id } });
    },
    onNext: (id) => go(items.findIndex((item) => item.id === id)),
  });

  // Ended or discarded on another device, or its last exercise removed.
  const over = session.endedAt !== null || session.deletedAt !== null || !current;
  useEffect(() => {
    if (over && !ending && !finished.current && router.canGoBack()) router.back();
  }, [over, ending, router]);

  const stepWidth = Math.max(MIN_STEP, stripWidth / Math.max(1, items.length));
  useEffect(() => {
    strip.current?.scrollTo({ x: stepWidth * (index + 0.5) - stripWidth / 2, animated: true });
  }, [index, stepWidth, stripWidth]);

  if (!current || !entry) return null;
  const next = items[index + 1];
  const doneCount = progress.filter(isFocusExerciseComplete).length;
  const goal = entry.targetSetCount;
  const done = isFocusExerciseComplete(entry);

  return (
    <>
      <Stack.Screen
        options={{
          unstable_headerRightItems: () =>
            // With everything logged, Finish takes Up next's place (issue #261).
            setCount > 0 && !complete
              ? [
                  {
                    type: "button",
                    label: "Finish",
                    variant: "done",
                    tintColor: colors.accent,
                    disabled: ending,
                    onPress: finish,
                  },
                ]
              : [],
        }}
      />
      <ScrollView
        ref={scroller}
        automaticallyAdjustKeyboardInsets
        contentContainerStyle={styles.content}
        contentInsetAdjustmentBehavior="automatic"
        keyboardDismissMode="interactive"
        keyboardShouldPersistTaps="handled"
        scrollToOverflowEnabled
        style={styles.screen}
      >
        <ScrollView
          ref={strip}
          horizontal
          keyboardShouldPersistTaps="handled"
          onLayout={(event) => setStripWidth(event.nativeEvent.layout.width)}
          showsHorizontalScrollIndicator={false}
        >
          {items.map((item, i) => {
            const complete = progress[i] !== undefined && isFocusExerciseComplete(progress[i]);
            const active = i === index;
            return (
              <Pressable
                key={item.id}
                accessibilityLabel={`${nameOf(item)}${complete ? ", done" : ""}`}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() => go(i)}
                style={[styles.step, { width: stepWidth }]}
              >
                <View
                  style={{
                    backgroundColor: active ? colors.accent : complete ? colors.done : colors.fill,
                    borderRadius: 6,
                    height: active ? 12 : 8,
                  }}
                />
              </Pressable>
            );
          })}
        </ScrollView>
        <View style={[styles.progress, { backgroundColor: colors.surface }]}>
          <View style={styles.line}>
            <Text style={[styles.sets, { color: colors.foreground }]}>
              {entry.loggedSetCount}
              {goal === null ? "" : ` of ${goal}`}{" "}
              {(goal ?? entry.loggedSetCount) === 1 ? "set" : "sets"}
            </Text>
            {done && <Icon name="checkmark" color={colors.done} size={16} />}
            <Text style={[styles.place, { color: colors.muted }]}>
              Exercise {index + 1} of {items.length} · {doneCount} done
            </Text>
          </View>
          {goal !== null && goal > 0 && (
            <View style={[styles.track, { backgroundColor: colors.fill }]}>
              <View
                style={{
                  backgroundColor: colors.done,
                  borderRadius: 4,
                  height: 8,
                  width: `${Math.min(1, entry.loggedSetCount / goal) * 100}%`,
                }}
              />
            </View>
          )}
        </View>
        {items
          .filter((item) => item.id === current.id || opened.has(item.id))
          .map((item) => (
            <View key={item.id} style={item.id !== current.id && styles.hidden}>
              {card(item)}
            </View>
          ))}
      </ScrollView>

      <View style={[styles.bottom, { paddingBottom: Math.max(12, insets.bottom) }]}>
        <RestBar sessionId={session.id} />
        <View style={styles.nav}>
          <Pressable
            accessibilityLabel="Previous exercise"
            accessibilityRole="button"
            accessibilityState={{ disabled: index === 0 }}
            disabled={index === 0}
            onPress={() => go(index - 1)}
            style={({ pressed }) => [
              styles.previous,
              {
                backgroundColor: colors.fill,
                opacity: index === 0 ? 0.4 : 1,
                transform: [{ scale: pressed ? 0.97 : 1 }],
              },
            ]}
          >
            <Icon name="chevron.left" color={colors.foreground} size={20} />
          </Pressable>
          {complete ? (
            <View style={styles.fill}>
              <Button label="Finish workout" busy={ending} onPress={finish} />
            </View>
          ) : (
            next && (
              <Pressable
                accessibilityLabel={`Up next, ${nameOf(next)}`}
                accessibilityRole="button"
                onPress={() => go(index + 1)}
                style={({ pressed }) => [
                  styles.next,
                  {
                    backgroundColor: done ? colors.accent : colors.fill,
                    transform: [{ scale: pressed ? 0.97 : 1 }],
                  },
                ]}
              >
                <View style={styles.fill}>
                  <Text
                    style={[
                      styles.upNext,
                      { color: done ? colors.accentForeground : colors.muted },
                    ]}
                  >
                    Up next
                  </Text>
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.nextName,
                      { color: done ? colors.accentForeground : colors.foreground },
                    ]}
                  >
                    {nameOf(next)}
                  </Text>
                </View>
                <Icon
                  name="chevron.right"
                  color={done ? colors.accentForeground : colors.foreground}
                  size={20}
                />
              </Pressable>
            )
          )}
        </View>
      </View>
    </>
  );
}

/** Past about seven exercises the strip scrolls rather than shrink a step below a fingertip (#683). */
const MIN_STEP = 44;

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { gap: 12, paddingBottom: 16, paddingHorizontal: 16 },
  step: { height: 44, justifyContent: "center", paddingHorizontal: 3 },
  progress: { borderRadius: RADIUS.row, gap: 10, paddingHorizontal: 16, paddingVertical: 14 },
  line: { alignItems: "center", flexDirection: "row", gap: 6 },
  sets: { fontSize: 17, fontVariant: ["tabular-nums"], fontWeight: "600" },
  place: { flex: 1, fontSize: 14, fontVariant: ["tabular-nums"], textAlign: "right" },
  track: { borderRadius: 4, height: 8, overflow: "hidden" },
  hidden: { display: "none" },
  bottom: { paddingHorizontal: 16, paddingTop: 8 },
  nav: { flexDirection: "row", gap: 10, minHeight: 56 },
  previous: {
    alignItems: "center",
    borderRadius: 28,
    height: 56,
    justifyContent: "center",
    width: 56,
  },
  next: {
    alignItems: "center",
    borderRadius: 28,
    flex: 1,
    flexDirection: "row",
    gap: 8,
    height: 56,
    paddingHorizontal: 22,
  },
  fill: { flex: 1, justifyContent: "center" },
  upNext: { fontSize: 13, fontWeight: "600" },
  nextName: { fontSize: 17, fontWeight: "600" },
});
