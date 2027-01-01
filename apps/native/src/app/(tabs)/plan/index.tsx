import { CardText, ListScreen } from "@/components/list-screen";
import { useLive } from "@/lib/db/use-live";
import type { ExerciseRow, RoutineExerciseRow, RoutineRow } from "@/lib/rows";
import { exerciseDisplayName, libraryFolders } from "@jim/core";

const NO_PROGRAM: ReadonlySet<string> = new Set();

export default function Plan() {
  const sections = useLive(["routines", "routineExercises", "exercises"], async (store) => {
    const [routines, items, exercises] = await Promise.all([
      store.all<RoutineRow>("routines"),
      store.all<RoutineExerciseRow>("routineExercises"),
      store.all<ExerciseRow>("exercises"),
    ]);
    const names = new Map(
      exercises.map((exercise) => [exercise.id, exerciseDisplayName(exercise)]),
    );
    const lifts = new Map<string, string[]>();
    for (const item of items.sort((a, b) => a.position - b.position)) {
      const name = names.get(item.exerciseId);
      if (item.deletedAt || !name) continue;
      lifts.set(item.routineId, [...(lifts.get(item.routineId) ?? []), name]);
    }
    const folders = libraryFolders(
      routines.filter((routine) => !routine.oneOff),
      NO_PROGRAM,
    );
    return folders.map(({ folder, routines }) => ({
      key: folder ?? "",
      title: folder ?? (folders.length > 1 ? "Other" : "Routines"),
      data: routines.map(({ id, name }) => ({ id, name, lifts: lifts.get(id) ?? [] })),
    }));
  });

  return (
    <ListScreen
      sections={sections}
      empty="No routines yet"
      renderCard={(routine) => (
        <CardText
          title={routine.name}
          detail={routine.lifts.length > 0 ? routine.lifts.join(", ") : "No exercises"}
        />
      )}
    />
  );
}
