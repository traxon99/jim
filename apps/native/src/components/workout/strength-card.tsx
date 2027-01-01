import { hapticLogged } from "@/lib/haptics";
import type { MenuItem } from "@/lib/menu";
import { showMenu } from "@/lib/menu";
import { RADIUS, useColors } from "@/lib/theme";
import { openWorkoutStore } from "@/lib/workout/store";
import { useLogGuard } from "@/lib/workout/use-log-guard";
import { useOpenField } from "@/lib/workout/use-open-field";
import type { Workout } from "@/lib/workout/use-workout";
import {
  type AccountSettings,
  DPR_CALL_MARKS,
  NO_PREVIOUS_SETS,
  SET_KINDS,
  type SessionExerciseRow,
  type SessionRow,
  type SessionSetDraftValues,
  type SetDraftProblem,
  type SetField,
  type SetRow,
  SetValueError,
  WARMUP_RAMP_SET_COUNT,
  addSetRow,
  canUnlogSet,
  completeSet,
  deleteSet,
  dprCalibrationLine,
  dprTargetLine,
  dprVolumeLine,
  dprWhyLine,
  editSet,
  exerciseDisplayName,
  formatClock,
  formatSetValue,
  isVisiblePrKind,
  lastTimeLine,
  normalizeDecimalInput,
  patchSessionExercise,
  planStrengthExercise,
  recordDprSuggestion,
  resolveStickyNote,
  ruleBadge,
  ruleWhyLine,
  setFieldEditPatch,
  setKindLabel,
  showsRpe,
  showsSetTypes,
  skipSetRow,
  unloggedSetDraft,
  unskipSetRow,
  updateSetKind,
} from "@jim/core";
import { useEffect, useState } from "react";
import {
  AccessibilityInfo,
  Alert,
  Keyboard,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { ExerciseFrame, Meta } from "./exercise-frame";
import { LogButton } from "./log-button";
import { NumberField } from "./number-field";

/** The rests the ⋯ menu offers; 0 turns the timer off. */
const REST_CHOICES = [0, 30, 60, 90, 120, 180, 300];

const NO_SETS: SetRow[] = [];

/** Runs a change to the workout. A number too big to save says so; anything else is a bug. */
export function attempt(change: () => Promise<unknown>): void {
  change().catch((error: unknown) => {
    if (error instanceof SetValueError) Alert.alert(error.message);
    else {
      console.error("[workout] change failed:", error);
      Alert.alert("Couldn’t save that. Try again.");
    }
  });
}

/** A strength exercise: its call, and a row for each set, logged and to log. */
export function StrengthCard({
  session,
  item,
  workout,
  settings,
  supersetLabel,
  menu,
  onLogged,
}: {
  session: SessionRow;
  item: SessionExerciseRow;
  workout: Workout;
  settings: AccountSettings;
  supersetLabel: string | null;
  menu: readonly MenuItem[];
  onLogged: (restSeconds: number, remaining: number) => void;
}) {
  const colors = useColors();
  const { progression, targets } = workout;
  const exercise = workout.exercises.get(item.exerciseId);
  const target = targets.get(item.exerciseId);
  const history = workout.history.get(item.exerciseId);
  const sets = workout.sets.get(item.id) ?? NO_SETS;
  const name = exercise ? exerciseDisplayName(exercise) : "Exercise";

  const [drafts, setDrafts] = useState<ReadonlyMap<number, SessionSetDraftValues>>(new Map());
  // Changes when a draft is set by something other than typing in its row.
  const [revision, setRevision] = useState(0);
  // The row being saved, drawn as logged at once rather than after the read back.
  const [saving, setSaving] = useState<number | null>(null);
  const [noteOpen, setNoteOpen] = useState(Boolean(item.notes));
  // Why the row just tapped can't be logged (issue #985).
  const [problem, setProblem] = useState<(SetDraftProblem & { index: number }) | null>(null);
  const guard = useLogGuard(sets);

  const { dpr, rule, volumeSets, restSeconds, plan } = planStrengthExercise({
    session,
    item,
    exercise,
    target,
    starter: workout.starters.get(item.exerciseId),
    sets,
    drafts,
    previousSets: history?.previous ?? NO_PREVIOUS_SETS,
    settings,
    progression,
  });
  const showRpe = showsRpe(settings);
  const showKinds = showsSetTypes(settings);
  const stickyNote = resolveStickyNote(item.stickyNote, history?.stickyNotes ?? []);
  const last = lastTimeLine(history?.previous.working ?? []);

  // What PRP suggested, saved once before anything is logged (issue #906).
  const suggests = dpr !== null && item.dprSuggestion == null && sets.length === 0;
  // biome-ignore lint/correctness/useExhaustiveDependencies: once per exercise; later calls would be ignored.
  useEffect(() => {
    if (!suggests || !dpr) return;
    openWorkoutStore()
      .then((store) => recordDprSuggestion(store, item.id, dpr, settings.dprAggressiveness))
      .catch((error: unknown) => console.error("[workout] suggestion failed:", error));
  }, [suggests, item.id]);

  function draft(index: number, patch: Partial<SessionSetDraftValues>) {
    if (problem?.index === index) setProblem(null);
    setDrafts((current) =>
      new Map(current).set(index, { ...(current.get(index) ?? plan.draftFor(index)), ...patch }),
    );
  }
  function setDraft(index: number, value: SessionSetDraftValues | null) {
    if (problem?.index === index) setProblem(null);
    setDrafts((current) => {
      const next = new Map(current);
      if (value) next.set(index, value);
      else next.delete(index);
      return next;
    });
    setRevision((current) => current + 1);
  }

  function logRow(index: number) {
    // Checked before the log guard, so a refused row never holds it.
    const found = plan.problemWith(index, exercise);
    setProblem(found && { index, ...found });
    if (found) AccessibilityInfo.announceForAccessibility(found.message);
    else attempt(() => guard.run(() => log(index)));
  }

  async function log(index: number) {
    setSaving(index);
    Keyboard.dismiss();
    try {
      const { prs } = await completeSet(await openWorkoutStore(), {
        userId: session.userId,
        sessionExerciseId: item.id,
        exerciseId: item.exerciseId,
        setIndex: index,
        ...plan.valuesFor(index),
      });
      hapticLogged(prs.some((pr) => isVisiblePrKind(pr.kind)));
      onLogged(restSeconds, plan.remainingAfterLogging(index));
    } catch (error) {
      setSaving(null);
      throw error;
    }
  }

  // Tapping a logged ✓ takes it back into the row, numbers and all (issue #645).
  async function unlog(set: SetRow) {
    // The second tap of a double tap on Log lands here.
    if (!canUnlogSet(set.completedAt, new Date())) return;
    const store = await openWorkoutStore();
    setSaving(null);
    setDraft(set.setIndex, unloggedSetDraft(set));
    await deleteSet(store, set);
    await unskipSetRow(store, item.id, set.setIndex);
  }

  async function remove(set: SetRow) {
    const store = await openWorkoutStore();
    setSaving(null);
    setDraft(set.setIndex, null);
    await deleteSet(store, set);
    // A deleted warm-up stays deleted; a working set's row comes back (issue #438).
    if (set.kind === "warmup") await skipSetRow(store, item.id, set.setIndex);
  }

  async function edit(set: SetRow, field: SetField, text: string) {
    const patch = setFieldEditPatch(set, field, normalizeDecimalInput(text));
    if (patch) await editSet(await openWorkoutStore(), { original: set, ...patch, kind: set.kind });
    else setRevision((current) => current + 1);
  }

  const save = (patch: Partial<SessionExerciseRow>) =>
    attempt(async () => patchSessionExercise(await openWorkoutStore(), item.id, patch));

  function rowMenu(index: number, label: string, set: SetRow | undefined) {
    const kind = plan.kindAt(index);
    const kinds = showKinds ? SET_KINDS.filter((option) => option !== kind) : [];
    showMenu(label === "W" ? "Warm-up set" : `Set ${label}`, [
      ...kinds.map((option) => ({
        label: setKindLabel(option),
        onSelect: () =>
          set
            ? attempt(async () => updateSetKind(await openWorkoutStore(), set, option))
            : draft(index, { kind: option }),
      })),
      {
        label: "Delete set",
        destructive: true,
        onSelect: () =>
          attempt(async () => {
            if (set) return remove(set);
            await skipSetRow(await openWorkoutStore(), item.id, index);
            setDraft(index, null);
          }),
      },
    ]);
  }

  function toggleWarmups() {
    setDrafts(new Map());
    setRevision((current) => current + 1);
    save({
      warmupSets: item.warmupSets ? null : WARMUP_RAMP_SET_COUNT,
      skippedSetIndices: null,
    });
  }

  const ownMenu: MenuItem[] = [
    ...(noteOpen ? [] : [{ label: "Add note", onSelect: () => setNoteOpen(true) }]),
    {
      label: stickyNote ? "Edit sticky note" : "Add sticky note",
      onSelect: () =>
        Alert.prompt(
          "Sticky note",
          undefined,
          // "" rather than null, so a cleared note stops earlier ones showing.
          (text) => save({ stickyNote: text.trim() }),
          "plain-text",
          stickyNote ?? "",
        ),
    },
    ...(sets.length === 0
      ? [
          {
            label: item.warmupSets ? "Remove warm-up sets" : "Add warm-up sets",
            onSelect: toggleWarmups,
          },
        ]
      : []),
    {
      label: "Rest timer",
      onSelect: () =>
        showMenu(
          "Rest after each set",
          REST_CHOICES.map((seconds) => ({
            label: `${seconds === 0 ? "Off" : formatClock(seconds)}${seconds === restSeconds ? " ✓" : ""}`,
            onSelect: () => save({ restSeconds: seconds }),
          })),
        ),
    },
  ];

  const rows = [
    ...sets.map((set, i) => ({ index: set.setIndex, set, label: plan.rowLabels[i] })),
    ...plan.toLog.map((index, i) => ({
      index,
      set: undefined,
      label: plan.rowLabels[sets.length + i],
    })),
  ];
  const targetLine = dpr && dprTargetLine(dpr, settings.units, plan.workingTarget);
  const calibrationLine = dprCalibrationLine(plan.calibrationLogged ? null : dpr, settings.units);
  const mark = dpr && DPR_CALL_MARKS[dpr.decision.call];

  return (
    <ExerciseFrame
      name={name}
      badge={supersetLabel}
      tag={
        mark
          ? {
              text: dpr.deloadWeek ? "Deload week" : `${mark.symbol} ${mark.word}`,
              label: mark.label,
            }
          : rule && { text: ruleBadge(rule), label: ruleBadge(rule) }
      }
      menu={[...ownMenu, ...menu]}
    >
      {last && <Meta>Last {last}</Meta>}
      {stickyNote ? (
        <Text
          style={[styles.sticky, { backgroundColor: colors.note, color: colors.noteForeground }]}
        >
          {stickyNote}
        </Text>
      ) : null}
      {!plan.previous && plan.targetText && <Meta>Target: {plan.targetText}</Meta>}
      {targetLine && <Meta strong>{targetLine}</Meta>}
      {calibrationLine && <Meta strong>{calibrationLine}</Meta>}
      {dpr && <Meta>{dprWhyLine(dpr.decision, settings.units)}</Meta>}
      {rule && <Meta>{ruleWhyLine(rule, settings.units)}</Meta>}
      {volumeSets !== null && target?.targetSets != null && volumeSets !== target.targetSets && (
        <Meta>{dprVolumeLine(volumeSets, target.targetSets)}</Meta>
      )}

      <View style={styles.table}>
        <View style={styles.row}>
          <Text style={[styles.head, styles.label, { color: colors.muted }]}>Set</Text>
          <Text style={[styles.head, styles.weight, { color: colors.muted }]}>
            {settings.units}
          </Text>
          <Text style={[styles.head, styles.narrow, { color: colors.muted }]}>Reps</Text>
          {showRpe && (
            <Text style={[styles.head, styles.narrow, { color: colors.muted }]}>RPE</Text>
          )}
          <View style={styles.action} />
        </View>
        {rows.map(({ index, set, label = "" }) => {
          const logged = set !== undefined || saving === index;
          const spoken = label === "W" ? "Warm-up set" : `Set ${label}`;
          const kind = plan.kindAt(index);
          const values = plan.draftFor(index);
          const field = (name: SetField) => {
            const common = { decimal: name !== "reps" };
            if (set) {
              const value = formatSetValue(set[name]);
              return (
                <LoggedField
                  {...common}
                  // Not the set's id: an edit replaces the set, and that would
                  // close the keyboard on the field just moved to.
                  key={`${index}:${value}:${revision}`}
                  label={`${spoken}, ${FIELD_LABELS[name]}`}
                  initial={value}
                  onSave={(text) => edit(set, name, text)}
                />
              );
            }
            const needsRpe = dpr !== null && kind === "working";
            const suggested =
              name === "weight" ? plan.dprSuggestsWeight(index) : plan.dprSuggestsReps(index);
            return (
              <NumberField
                {...common}
                key={`${index}:${revision}`}
                label={`${spoken}, ${FIELD_LABELS[name]}`}
                initial={values[name]}
                placeholder={
                  name === "weight"
                    ? plan.suggestedWeightFor(index)
                    : name === "reps"
                      ? plan.suggestedRepsFor(index)
                      : "—"
                }
                outline={
                  name === "rpe" ? (needsRpe ? "needed" : "none") : suggested ? "suggested" : "none"
                }
                onChange={(text) => draft(index, { [name]: normalizeDecimalInput(text) })}
              />
            );
          };
          return (
            <View key={index} style={[styles.row, logged && { backgroundColor: colors.doneWash }]}>
              <Pressable
                accessibilityLabel={`${spoken}${kind === "failure" ? ", to failure" : ""}, options`}
                accessibilityRole="button"
                onPress={() => rowMenu(index, label, set)}
                style={[styles.label, styles.kind]}
              >
                <Text
                  style={[
                    styles.number,
                    { color: kind === "warmup" ? colors.warmup : colors.foreground },
                  ]}
                >
                  {label}
                </Text>
                {(kind === "failure" || kind === "drop") && (
                  <Text style={[styles.tiny, { color: colors.muted }]}>{setKindLabel(kind)}</Text>
                )}
                {set && workout.recordIds.has(set.id) && (
                  <Text style={[styles.tiny, { color: colors.warmup, fontWeight: "700" }]}>PR</Text>
                )}
              </Pressable>
              <View style={styles.weight}>{field("weight")}</View>
              <View style={styles.narrow}>{field("reps")}</View>
              {showRpe && <View style={styles.narrow}>{field("rpe")}</View>}
              <View style={styles.action}>
                <LogButton
                  label={logged ? `${spoken} logged, undo` : `Log ${spoken.toLowerCase()}`}
                  state={logged ? "logged" : index === plan.nextIndex ? "next" : "later"}
                  onPress={() => (set ? attempt(() => unlog(set)) : logRow(index))}
                />
              </View>
            </View>
          );
        })}
      </View>
      {problem && <Text style={{ color: colors.danger, fontSize: 14 }}>{problem.message}</Text>}

      <Pressable
        accessibilityRole="button"
        onPress={() =>
          attempt(async () => addSetRow(await openWorkoutStore(), item.id, plan.kindAt))
        }
        style={styles.add}
      >
        <Text style={{ color: colors.foreground, fontSize: 15, fontWeight: "600" }}>
          + Add set{restSeconds > 0 ? ` (${formatClock(restSeconds)})` : ""}
        </Text>
      </Pressable>
      {noteOpen && (
        <NoteField
          label={`${name} note`}
          initial={item.notes ?? ""}
          onSave={async (text) => {
            const note = text.trim();
            if (!note) setNoteOpen(false);
            await patchSessionExercise(await openWorkoutStore(), item.id, { notes: note || null });
          }}
        />
      )}
    </ExerciseFrame>
  );
}

/** A logged set's number; changing it saves a new version of the set. */
function LoggedField({
  onSave,
  ...field
}: {
  label: string;
  initial: string;
  decimal: boolean;
  onSave: (text: string) => Promise<unknown>;
}) {
  const open = useOpenField(onSave);
  return (
    <NumberField
      {...field}
      placeholder="—"
      onChange={open.type}
      onLeave={() => attempt(open.save)}
    />
  );
}

function NoteField({
  label,
  initial,
  onSave,
}: {
  label: string;
  initial: string;
  onSave: (text: string) => Promise<unknown>;
}) {
  const colors = useColors();
  const open = useOpenField(onSave);
  return (
    <TextInput
      accessibilityLabel={label}
      defaultValue={initial}
      multiline
      onChangeText={open.type}
      onEndEditing={() => attempt(open.save)}
      placeholder="Note"
      placeholderTextColor={colors.muted}
      style={[styles.note, { backgroundColor: colors.fill, color: colors.foreground }]}
    />
  );
}

const FIELD_LABELS: Record<SetField, string> = { weight: "weight", reps: "reps", rpe: "RPE" };

const styles = StyleSheet.create({
  sticky: {
    borderRadius: RADIUS.control,
    fontSize: 14,
    lineHeight: 19,
    overflow: "hidden",
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  table: { gap: 4, marginHorizontal: -8 },
  row: {
    alignItems: "center",
    borderRadius: RADIUS.control + 4,
    flexDirection: "row",
    gap: 6,
    paddingHorizontal: 4,
    paddingVertical: 4,
  },
  head: { fontSize: 12, fontWeight: "600", textAlign: "center" },
  label: { width: 40 },
  kind: { minHeight: 44, alignItems: "center", justifyContent: "center" },
  number: { fontSize: 17, fontWeight: "700", fontVariant: ["tabular-nums"] },
  tiny: { fontSize: 10 },
  weight: { flex: 1 },
  narrow: { width: 60 },
  action: { width: 48, alignItems: "flex-end" },
  add: { alignSelf: "flex-start", minHeight: 44, justifyContent: "center" },
  note: {
    borderRadius: RADIUS.control,
    fontSize: 15,
    minHeight: 44,
    paddingHorizontal: 12,
    paddingVertical: 12,
  },
});
