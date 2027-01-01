import { Button } from "@/components/button";
import { Icon } from "@/components/icon";
import { SyncRow } from "@/components/sync-row";
import { useSession } from "@/lib/auth/session";
import { useLive } from "@/lib/db/use-live";
import { showMenu } from "@/lib/menu";
import type { ProgramRoutineRow, ProgramRow, RoutineRow } from "@/lib/rows";
import { RADIUS, useColors } from "@/lib/theme";
import { useToday } from "@/lib/use-today";
import { type StartRequest, startWorkout } from "@/lib/workout/actions";
import { useSessions } from "@/lib/workout/sessions";
import { useProgression } from "@/lib/workout/use-progression";
import {
  SESSION_INTENSITIES,
  SESSION_INTENSITY_LABELS,
  dayKey,
  finishedRoutineIds,
  formatLastDone,
  isRestDay,
  isWarmupRoutine,
  lastDoneByRoutine,
  libraryFolders,
  oneOffStatus,
  programSuggestion,
  upNextHeading,
  upcomingDayLabel,
} from "@jim/core";
import { type ReactNode, useState } from "react";
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

/** The Lift tab between workouts: what's next, and every other way to start. */
export function LiftHome() {
  const sessions = useSessions();
  const colors = useColors();
  const today = useToday();
  const { account } = useSession();
  const progression = useProgression();
  const [starting, setStarting] = useState(false);
  const plan = useLive(["programs", "programRoutines", "routines"], async (store) => {
    const [programs, steps, routines] = await Promise.all([
      store.all<ProgramRow>("programs"),
      store.all<ProgramRoutineRow>("programRoutines"),
      store.all<RoutineRow>("routines"),
    ]);
    const program = programs.find((row) => row.isActive && !row.deletedAt) ?? null;
    return { program, routines, steps: steps.filter((step) => step.programId === program?.id) };
  });

  function start(request: StartRequest) {
    if (starting || !account) return;
    setStarting(true);
    // Once it's started, this screen gives way to the workout.
    startWorkout(account.id, request).catch((error: unknown) => {
      console.error("[workout] start failed:", error);
      setStarting(false);
      Alert.alert("Couldn’t start the workout. Try again.");
    });
  }

  // With PRP on, how hard to push changes today's targets (issue #235).
  function startRoutine(routineId: string) {
    if (!progression?.dpr) return start({ kind: "routine", routineId, intensity: null });
    showMenu(
      "How hard today?",
      SESSION_INTENSITIES.map((intensity) => ({
        label: SESSION_INTENSITY_LABELS[intensity],
        onSelect: () => start({ kind: "routine", routineId, intensity }),
      })),
    );
  }

  if (!plan) return <ScrollView contentInsetAdjustmentBehavior="automatic" />;

  const { program, routines, steps } = plan;
  const suggestion =
    program &&
    programSuggestion({ mode: program.mode, items: steps, sessions, routines, now: today });
  const next = suggestion?.next;
  const upNext = next ? suggestion.routine : null;
  const resting = next ? isRestDay(next) : false;
  const clock = { now: today, today: dayKey(today), finished: finishedRoutineIds(sessions) };
  const oneOffs = routines.filter(
    (routine) => routine.oneOff && oneOffStatus(routine, clock) === "live",
  );
  const lastDone = lastDoneByRoutine(sessions);
  const others = libraryFolders(
    routines.filter(
      (routine) => !routine.oneOff && !isWarmupRoutine(routine) && routine.id !== upNext?.id,
    ),
    new Set(),
  );

  const row = (routine: RoutineRow, detail: string) => (
    <Pressable
      key={routine.id}
      accessibilityLabel={`Start ${routine.name}`}
      accessibilityHint={detail}
      accessibilityRole="button"
      disabled={starting}
      onPress={() => startRoutine(routine.id)}
      style={({ pressed }) => [
        styles.row,
        { backgroundColor: colors.surface, transform: [{ scale: pressed ? 0.97 : 1 }] },
      ]}
    >
      <View style={{ flex: 1, gap: 2 }}>
        <Text numberOfLines={1} style={[styles.rowName, { color: colors.foreground }]}>
          {routine.name}
        </Text>
        <Text style={{ color: colors.muted, fontSize: 14 }}>{detail}</Text>
      </View>
      <View style={[styles.play, { backgroundColor: colors.fill }]}>
        <Icon name="play.fill" color={colors.foreground} size={14} />
      </View>
    </Pressable>
  );

  return (
    <ScrollView
      contentContainerStyle={styles.content}
      contentInsetAdjustmentBehavior="automatic"
      style={{ backgroundColor: colors.background }}
    >
      <SyncRow />
      {oneOffs.length > 0 && (
        <Section title="Today">{oneOffs.map((routine) => row(routine, "Just for today"))}</Section>
      )}
      {program && next && upNext && (
        <View style={[styles.card, { backgroundColor: colors.surface }]}>
          <View style={{ gap: 2 }}>
            <Text style={[styles.eyebrow, { color: colors.muted }]}>
              {resting ? "Today" : upNextHeading(next, today)}
            </Text>
            <Text accessibilityRole="header" style={[styles.lead, { color: colors.foreground }]}>
              {resting ? "Rest day" : upNext.name}
            </Text>
            <Text style={{ color: colors.muted, fontSize: 15 }}>
              {resting
                ? `Next: ${upNext.name}${next.date ? ` · ${upcomingDayLabel(next.date, today)}` : ""}`
                : program.name}
            </Text>
          </View>
          <Button
            label={`Start ${upNext.name}`}
            busy={starting}
            tone={resting ? "quiet" : "accent"}
            onPress={() => startRoutine(upNext.id)}
          />
        </View>
      )}
      <View style={styles.tiles}>
        <Tile
          icon="plus"
          label="Empty"
          hint="Log freely"
          disabled={starting}
          onPress={() => start({ kind: "empty" })}
        />
        <Tile
          icon="bolt.fill"
          label="Smart"
          hint="Built for today"
          disabled={starting}
          onPress={() => start({ kind: "smart" })}
        />
      </View>
      {others.map(({ folder, routines }) => (
        <Section
          key={folder ?? ""}
          title={folder ?? (upNext ? "Other routines" : "Start from a routine")}
        >
          {routines.map((routine) => {
            const done = lastDone.get(routine.id);
            return row(routine, done ? formatLastDone(done, today) : "Not done yet");
          })}
        </Section>
      ))}
    </ScrollView>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  const colors = useColors();
  return (
    <View style={{ gap: 8 }}>
      <Text accessibilityRole="header" style={[styles.section, { color: colors.foreground }]}>
        {title}
      </Text>
      {children}
    </View>
  );
}

function Tile({
  icon,
  label,
  hint,
  disabled,
  onPress,
}: {
  icon: "plus" | "bolt.fill";
  label: string;
  hint: string;
  disabled: boolean;
  onPress: () => void;
}) {
  const colors = useColors();
  return (
    <Pressable
      accessibilityLabel={`Start ${label.toLowerCase()} workout`}
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.tile,
        { backgroundColor: colors.surface, transform: [{ scale: pressed ? 0.97 : 1 }] },
      ]}
    >
      <Icon name={icon} color={colors.foreground} size={20} />
      <View>
        <Text style={[styles.rowName, { color: colors.foreground }]}>{label}</Text>
        <Text style={{ color: colors.muted, fontSize: 13 }}>{hint}</Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: 16, paddingBottom: 24, gap: 16 },
  card: { borderRadius: RADIUS.card, padding: 16, gap: 16 },
  eyebrow: { fontSize: 13, fontWeight: "600" },
  lead: { fontSize: 28, fontWeight: "700", letterSpacing: -0.6 },
  tiles: { flexDirection: "row", gap: 8 },
  tile: { flex: 1, borderRadius: RADIUS.tile, padding: 16, gap: 12 },
  section: { fontSize: 20, fontWeight: "700", paddingHorizontal: 4 },
  row: {
    alignItems: "center",
    borderRadius: RADIUS.row,
    flexDirection: "row",
    gap: 12,
    minHeight: 64,
    paddingLeft: 16,
    paddingRight: 10,
    paddingVertical: 10,
  },
  rowName: { fontSize: 17, fontWeight: "600", letterSpacing: -0.2 },
  play: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" },
});
