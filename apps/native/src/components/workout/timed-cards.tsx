import { hapticLogged } from "@/lib/haptics";
import type { MenuItem } from "@/lib/menu";
import { RADIUS, useColors } from "@/lib/theme";
import { openWorkoutStore } from "@/lib/workout/store";
import { useLogGuard } from "@/lib/workout/use-log-guard";
import {
  type AccountSettings,
  type CompleteSetInput,
  type ExerciseRow,
  type RoutineExerciseRow,
  type SessionExerciseRow,
  type SetRow,
  canUnlogSet,
  cardioDistanceUnitLabel,
  cardioDistanceValue,
  cardioInputToDistance,
  cardioKindOf,
  cardioProfile,
  completeSet,
  deleteSet,
  distanceUnitFor,
  durationDigitsText,
  durationFromDigits,
  exerciseDisplayName,
  formatCardioSetFor,
  formatDuration,
  nextSetIndex,
  normalizeDecimalInput,
  parseSetDraftNumber,
  planWarmupExercise,
  restSecondsFor,
  suggestedCardioSet,
} from "@jim/core";
import { useState } from "react";
import { Keyboard, StyleSheet, Text, View } from "react-native";
import { ExerciseFrame, Meta } from "./exercise-frame";
import { LogButton } from "./log-button";
import { NumberField } from "./number-field";
import { attempt } from "./strength-card";

interface CardProps {
  userId: string;
  item: SessionExerciseRow;
  exercise: ExerciseRow;
  target: RoutineExerciseRow | undefined;
  sets: readonly SetRow[];
  menu: readonly MenuItem[];
}

function useSetLog({ userId, item, sets }: Pick<CardProps, "userId" | "item" | "sets">) {
  const guard = useLogGuard(sets);
  return {
    log: (
      values: Pick<CompleteSetInput, "kind" | "reps" | "distance" | "durationSeconds">,
      after: () => void,
    ) =>
      attempt(() =>
        guard.run(async () => {
          Keyboard.dismiss();
          await completeSet(await openWorkoutStore(), {
            userId,
            sessionExerciseId: item.id,
            exerciseId: item.exerciseId,
            setIndex: nextSetIndex(sets),
            weight: null,
            ...values,
          });
          hapticLogged();
          after();
        }),
      ),
    undo: (set: SetRow) =>
      attempt(async () => {
        if (canUnlogSet(set.completedAt, new Date()))
          await deleteSet(await openWorkoutStore(), set);
      }),
  };
}

function LoggedRow({ text, onUndo }: { text: string; onUndo: () => void }) {
  const colors = useColors();
  return (
    <View style={[styles.row, { backgroundColor: colors.doneWash }]}>
      <Text style={[styles.logged, { color: colors.foreground }]}>{text}</Text>
      <LogButton label={`${text} logged, undo`} state="logged" onPress={onUndo} />
    </View>
  );
}

/** A warm-up or stretch (issue #59): sets of reps or of a held time, one tap each when planned. */
export function WarmupCard({ exercise, target, menu, ...log }: CardProps) {
  const colors = useColors();
  const [text, setText] = useState("");
  const { log: save, undo } = useSetLog(log);
  const { sets } = log;
  const { timed, planned, targetSets } = planWarmupExercise(exercise, target);
  const unit = timed ? "sec" : "reps";
  const typed = Math.round(parseSetDraftNumber(text) ?? 0);
  const amount = typed > 0 ? typed : planned;

  return (
    <ExerciseFrame name={exerciseDisplayName(exercise)} menu={menu}>
      {planned !== null && (
        <Meta>
          {targetSets} × {planned} {unit}
        </Meta>
      )}
      {sets.map((set) => (
        <LoggedRow
          key={set.id}
          text={`${(timed ? set.durationSeconds : set.reps) ?? "—"} ${unit}`}
          onUndo={() => undo(set)}
        />
      ))}
      {(planned === null || sets.length < targetSets) && (
        <View style={styles.row}>
          <View style={styles.field}>
            <NumberField
              key={sets.length}
              label={timed ? "Seconds" : "Reps"}
              placeholder={planned === null ? "" : String(planned)}
              onChange={setText}
            />
          </View>
          <Text style={[styles.unit, { color: colors.muted }]}>{unit}</Text>
          <LogButton
            label={`Log set ${sets.length + 1}`}
            state="next"
            disabled={amount === null}
            onPress={() =>
              save(
                {
                  kind: "warmup",
                  reps: timed ? null : amount,
                  durationSeconds: timed ? amount : null,
                },
                () => setText(""),
              )
            }
          />
        </View>
      )}
    </ExerciseFrame>
  );
}

/**
 * Cardio (issue #423): distance and time in the sport's own units. Blank
 * boxes log what they suggest: this workout's last set, else the routine's
 * time, so repeating an interval is one tap.
 */
export function CardioCard({
  exercise,
  target,
  menu,
  settings,
  onLogged,
  ...log
}: CardProps & {
  settings: AccountSettings;
  onLogged: (restSeconds: number, remaining: number) => void;
}) {
  const colors = useColors();
  const [distance, setDistance] = useState("");
  const [digits, setDigits] = useState("");
  const { log: save, undo } = useSetLog(log);
  const { sets, item } = log;
  const unit = distanceUnitFor(settings.units);
  const profile = cardioProfile(cardioKindOf(exercise));
  const tracksDistance =
    exercise.trackingType === "distance" || exercise.trackingType === "distance_time";
  const tracksTime = exercise.trackingType !== "distance";

  const suggested = suggestedCardioSet(exercise, target, sets);
  const typedDistance = parseSetDraftNumber(distance);
  const typed = {
    distance: typedDistance ? cardioInputToDistance(typedDistance, unit, profile) : null,
    seconds: durationFromDigits(digits),
  };
  // Once anything is typed, a blank box means not measured, not "same again".
  const values = distance.trim() || digits ? typed : suggested;

  return (
    <ExerciseFrame name={exerciseDisplayName(exercise)} menu={menu}>
      {sets.map((set) => (
        <LoggedRow
          key={set.id}
          text={formatCardioSetFor(
            {
              distance: set.distance === null ? null : Number(set.distance),
              durationSeconds: set.durationSeconds,
            },
            unit,
            profile,
          )}
          onUndo={() => undo(set)}
        />
      ))}
      <View style={[styles.row, { alignItems: "flex-start" }]}>
        {tracksDistance && (
          <View style={styles.field}>
            <NumberField
              key={sets.length}
              decimal
              label="Distance"
              placeholder={cardioDistanceValue(suggested.distance, unit, profile) ?? "—"}
              onChange={(text) => setDistance(normalizeDecimalInput(text))}
            />
            <Text style={[styles.unit, { color: colors.muted }]}>
              {cardioDistanceUnitLabel(profile, unit)}
            </Text>
          </View>
        )}
        {tracksTime && (
          <View style={styles.field}>
            <NumberField
              key={sets.length}
              label="Time, minutes and seconds"
              placeholder={suggested.seconds === null ? "—" : formatDuration(suggested.seconds)}
              onChange={(text) => setDigits(text.replace(/\D/g, ""))}
            />
            <Text style={[styles.unit, { color: colors.muted }]}>
              {digits ? durationDigitsText(digits) : "min sec"}
            </Text>
          </View>
        )}
        <LogButton
          label={`Log set ${sets.length + 1}`}
          state="next"
          disabled={values.distance === null && values.seconds === null}
          onPress={() =>
            save(
              {
                kind: "working",
                reps: null,
                distance: tracksDistance ? values.distance : null,
                durationSeconds: tracksTime ? values.seconds : null,
              },
              () => {
                setDistance("");
                setDigits("");
                onLogged(
                  restSecondsFor(item, target, settings),
                  Math.max(0, (target?.targetSets ?? 0) - sets.length - 1),
                );
              },
            )
          }
        />
      </View>
    </ExerciseFrame>
  );
}

const styles = StyleSheet.create({
  row: {
    alignItems: "center",
    borderRadius: RADIUS.control + 4,
    flexDirection: "row",
    gap: 8,
    marginHorizontal: -8,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  logged: { flex: 1, fontSize: 17, fontWeight: "600", fontVariant: ["tabular-nums"] },
  field: { flex: 1, gap: 2 },
  unit: { fontSize: 13, fontVariant: ["tabular-nums"], textAlign: "center" },
});
