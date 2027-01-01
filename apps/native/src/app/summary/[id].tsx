import { Button } from "@/components/button";
import { useLive } from "@/lib/db/use-live";
import { useSettings } from "@/lib/settings";
import { RADIUS, useColors } from "@/lib/theme";
import { workoutStore } from "@/lib/workout/store";
import { useProgression } from "@/lib/workout/use-progression";
import {
  PR_KIND_LABELS,
  buildSessionDetailExercises,
  buildSummaryExerciseRows,
  distanceUnitFor,
  dprCallFor,
  dprTargetLine,
  formatCompact,
  formatMinutes,
  isVisiblePr,
  repsAtWeightExerciseIds,
  resolveCurrentRows,
  summarizeSession,
  summaryInputSets,
} from "@jim/core";
import { useLocalSearchParams, useRouter } from "expo-router";
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from "react-native";

const DAY = new Intl.DateTimeFormat(undefined, { weekday: "long", month: "short", day: "numeric" });

/** A finished workout: what it came to, its records, and each lift's sets. */
export default function Summary() {
  const colors = useColors();
  const router = useRouter();
  const settings = useSettings();
  const progression = useProgression();
  const { id } = useLocalSearchParams<{ id: string }>();
  const workout = useLive(
    ["sessions", "sets", "personalRecords"],
    async (database) => {
      const store = workoutStore(database);
      const session = await store.get("sessions", id);
      if (!session?.endedAt) return null;
      const [items, records] = await Promise.all([
        store.where("sessionExercises", "sessionId", [id]),
        store.all("personalRecords"),
      ]);
      const [sets, rows, targets] = await Promise.all([
        store.where(
          "sets",
          "sessionExerciseId",
          items.map((item) => item.id),
        ),
        Promise.all(items.map((item) => store.get("exercises", item.exerciseId))),
        session.routineId
          ? store.where("routineExercises", "routineId", [session.routineId])
          : Promise.resolve([]),
      ]);
      const exercises = rows.filter((row) => row !== undefined);
      const groups = buildSessionDetailExercises(id, items, exercises, sets, records);
      const live = new Set(
        resolveCurrentRows(sets)
          .filter((set) => !set.deletedAt)
          .map((set) => set.id),
      );
      const byReps = repsAtWeightExerciseIds(exercises);
      const prs = records.filter(
        (record) =>
          !record.deletedAt &&
          record.setId !== null &&
          live.has(record.setId) &&
          isVisiblePr(record, byReps),
      );
      return {
        session,
        groups,
        targets: targets.filter((target) => !target.deletedAt),
        totals: summarizeSession(
          summaryInputSets(groups),
          session.startedAt,
          session.endedAt,
          prs.length,
        ),
      };
    },
    id,
  );

  if (!workout) return <ActivityIndicator accessibilityLabel="Loading" style={{ flex: 1 }} />;

  const { session, totals } = workout;
  const rows = buildSummaryExerciseRows(workout.groups, distanceUnitFor(settings.units));
  const stats = [
    { label: "Time", value: formatMinutes(Math.round(totals.durationSeconds / 60)) },
    { label: `Volume (${settings.units})`, value: formatCompact(totals.totalVolume) },
    { label: totals.setCount === 1 ? "Set" : "Sets", value: String(totals.setCount) },
    { label: totals.prCount === 1 ? "PR" : "PRs", value: String(totals.prCount) },
  ];

  function nextTime(exerciseId: string): string | null {
    const context = progression?.dpr;
    if (!context) return null;
    const target = workout?.targets.find((item) => item.exerciseId === exerciseId);
    // Next time's weight is one this gym's machine has (issue #852), or with
    // no gym picked, the one the lift was last done on.
    const gymId = session.gymId ?? undefined;
    const call = dprCallFor(context, exerciseId, target ?? null, undefined, undefined, gymId);
    return call && dprTargetLine(call, settings.units);
  }

  return (
    <ScrollView
      contentContainerStyle={styles.content}
      contentInsetAdjustmentBehavior="automatic"
      style={{ backgroundColor: colors.background }}
    >
      <View style={{ gap: 2, paddingHorizontal: 4 }}>
        <Text accessibilityRole="header" style={[styles.title, { color: colors.foreground }]}>
          {session.name ?? "Workout"}
        </Text>
        <Text style={{ color: colors.muted, fontSize: 15 }}>{DAY.format(session.startedAt)}</Text>
      </View>
      <View style={[styles.stats, { backgroundColor: colors.surface }]}>
        {stats.map(({ label, value }) => (
          <View key={label} accessible style={styles.stat}>
            <Text style={[styles.value, { color: colors.foreground }]}>{value}</Text>
            <Text style={{ color: colors.muted, fontSize: 12 }}>{label}</Text>
          </View>
        ))}
      </View>
      <View style={[styles.lifts, { backgroundColor: colors.surface }]}>
        {rows.map((row) => {
          const next = nextTime(row.exerciseId);
          return (
            <View key={row.sessionExerciseId} accessible style={styles.lift}>
              <View style={styles.liftHead}>
                <Text style={[styles.liftName, { color: colors.foreground }]}>
                  {row.exerciseName}
                </Text>
                {row.prKinds.length > 0 && (
                  <Text style={{ color: colors.warmup, fontSize: 13, fontWeight: "700" }}>
                    PR {row.prKinds.map((kind) => PR_KIND_LABELS[kind]).join(", ")}
                  </Text>
                )}
              </View>
              <Text style={[styles.sets, { color: colors.muted }]}>{row.setsLine}</Text>
              {next && (
                <Text style={[styles.sets, { color: colors.foreground }]}>
                  Next time: {next.replace(/^Target: /, "")}
                </Text>
              )}
            </View>
          );
        })}
      </View>
      <Button label="Done" onPress={() => router.back()} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, gap: 16 },
  title: { fontSize: 28, fontWeight: "700", letterSpacing: -0.6 },
  stats: { borderRadius: RADIUS.card, flexDirection: "row", paddingVertical: 16 },
  stat: { alignItems: "center", flex: 1, gap: 2 },
  value: { fontSize: 22, fontWeight: "700", fontVariant: ["tabular-nums"] },
  lifts: { borderRadius: RADIUS.card, gap: 16, padding: 16 },
  lift: { gap: 2 },
  liftHead: { alignItems: "baseline", flexDirection: "row", gap: 8 },
  liftName: { flex: 1, fontSize: 17, fontWeight: "600" },
  sets: { fontSize: 15, fontVariant: ["tabular-nums"] },
});
