import type { MenuItem } from "@/lib/menu";
import { showMenu } from "@/lib/menu";
import type { SessionExerciseRow, SessionRow } from "@/lib/rows";
import { useSettings } from "@/lib/settings";
import { finishWorkout } from "@/lib/workout/actions";
import { saveOpenFields } from "@/lib/workout/open-fields";
import { restTimer } from "@/lib/workout/rest";
import { openWorkoutStore } from "@/lib/workout/store";
import type { Workout } from "@/lib/workout/use-workout";
import {
  afterSetLogged,
  applySupersetChanges,
  exerciseDisplayName,
  formSupersetIn,
  isCardioExercise,
  isWarmupExercise,
  isWorkoutComplete,
  leaveSuperset,
  removeSessionExercise,
  supersetBlocks,
  supersetLabels,
  supersetLinks,
} from "@jim/core";
import { useRouter } from "expo-router";
import { useState } from "react";
import { Alert } from "react-native";
import { StrengthCard, attempt } from "./strength-card";
import { CardioCard, WarmupCard } from "./timed-cards";

/** What the workout's list and Focus view both do: each exercise's card, and finishing. */
export function useWorkoutCards({
  session,
  workout,
  onFinished,
  onNext,
}: {
  session: SessionRow;
  workout: Workout;
  /** Finished with something logged, so there's a summary to show. */
  onFinished: () => void;
  /** A logged set hands over to the next exercise of its superset. */
  onNext?: (id: string) => void;
}) {
  const router = useRouter();
  const settings = useSettings();
  const [ending, setEnding] = useState(false);
  const { main, progress } = workout;
  const labels = supersetLabels(main);
  const setCount = [...workout.sets.values()].reduce((sum, sets) => sum + sets.length, 0);
  const mainIds = new Set(main.map((item) => item.id));
  const lifting = progress.filter((entry) => mainIds.has(entry.id));
  const complete = setCount > 0 && isWorkoutComplete(lifting.length > 0 ? lifting : progress);

  function finish() {
    setEnding(true);
    attempt(async () => {
      try {
        await saveOpenFields();
        if (await finishWorkout(session)) onFinished();
      } finally {
        setEnding(false);
      }
    });
  }

  function handleLogged(itemId: string, restSeconds: number, remaining: number) {
    const next = afterSetLogged({
      items: main,
      progress,
      loggedId: itemId,
      restSeconds,
      remaining,
    });
    if (next.rest) restTimer.start(session.id, restSeconds);
    else restTimer.skip();
    if (next.nextId) onNext?.(next.nextId);
  }

  const nameOf = (item: SessionExerciseRow) => {
    const exercise = workout.exercises.get(item.exerciseId);
    return exercise ? exerciseDisplayName(exercise) : "Exercise";
  };

  function remove(item: SessionExerciseRow) {
    const go = () =>
      attempt(async () => removeSessionExercise(await openWorkoutStore(), main, item.id));
    const count = workout.sets.get(item.id)?.length ?? 0;
    if (count === 0) return go();
    const what = count === 1 ? "its logged set" : `its ${count} logged sets`;
    Alert.alert(`Remove ${nameOf(item)}?`, `This deletes ${what} from the workout.`, [
      { text: "Cancel", style: "cancel" },
      { text: "Remove", style: "destructive", onPress: go },
    ]);
  }

  /** Pairs the exercise with another, or adds one more to the superset it's in. */
  function pickPartner(item: SessionExerciseRow) {
    const members =
      supersetBlocks(main)
        .find((block) => block.items.some((member) => member.id === item.id))
        ?.items.map((member) => member.id) ?? [];
    showMenu(
      `Superset ${nameOf(item)} with`,
      main
        .filter((other) => !members.includes(other.id))
        .map((other) => ({
          label: nameOf(other),
          onSelect: () =>
            attempt(async () =>
              formSupersetIn(
                await openWorkoutStore(),
                "sessionExercises",
                main,
                [...members, other.id],
                members,
              ),
            ),
        })),
    );
  }

  function menuFor(item: SessionExerciseRow): MenuItem[] {
    const index = main.findIndex((other) => other.id === item.id);
    const links = supersetLinks(main);
    const linked = index >= 0 && (links[index - 1] === true || links[index] === true);
    const logged = (workout.sets.get(item.id)?.length ?? 0) > 0;
    return [
      ...(logged
        ? []
        : [
            {
              label: "Replace exercise",
              onSelect: () =>
                router.push({
                  pathname: "/pick-exercise",
                  params: { sessionId: session.id, replacing: item.id },
                }),
            },
          ]),
      ...(index >= 0 && main.length > 1
        ? [
            {
              label: linked ? "Add to superset" : "Create superset",
              onSelect: () => pickPartner(item),
            },
          ]
        : []),
      ...(linked
        ? [
            {
              label: "Remove from superset",
              onSelect: () =>
                attempt(async () =>
                  applySupersetChanges(
                    await openWorkoutStore(),
                    "sessionExercises",
                    main,
                    leaveSuperset(main, index),
                  ),
                ),
            },
          ]
        : []),
      { label: "Remove exercise", destructive: true, onSelect: () => remove(item) },
    ];
  }

  function card(item: SessionExerciseRow) {
    const exercise = workout.exercises.get(item.exerciseId);
    const sets = workout.sets.get(item.id) ?? [];
    const target = workout.targets.get(item.exerciseId);
    const shared = { item, target, sets, menu: menuFor(item), userId: session.userId };
    const onLogged = (rest: number, remaining: number) => handleLogged(item.id, rest, remaining);
    if (exercise && isWarmupExercise(exercise)) {
      return <WarmupCard key={item.id} exercise={exercise} {...shared} />;
    }
    if (exercise && isCardioExercise(exercise)) {
      return (
        <CardioCard
          key={item.id}
          exercise={exercise}
          settings={settings}
          onLogged={onLogged}
          {...shared}
        />
      );
    }
    return (
      <StrengthCard
        // A replaced lift starts clean: what was typed was for the old one.
        key={`${item.id}:${item.exerciseId}`}
        session={session}
        item={item}
        workout={workout}
        settings={settings}
        supersetLabel={labels.get(item.id) ?? null}
        menu={shared.menu}
        onLogged={onLogged}
      />
    );
  }

  return { card, complete, ending, finish, labels, nameOf, setCount };
}
