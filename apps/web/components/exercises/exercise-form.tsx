"use client";

import { MuscleTreePicker } from "@/components/exercises/muscle-tree-picker";
import { ChevronLeft } from "@/components/icons/solar";
import { LoadingText } from "@/components/loading-text";
import { BackLink } from "@/components/page-header";
import { mutate } from "@/lib/db/mutate";
import { type ExerciseRow, db } from "@/lib/db/schema";
import { sortGyms } from "@/lib/gyms";
import { DEFAULT_SETTINGS, showsMuscleDetail } from "@/lib/settings";
import { getDeviceId } from "@/lib/sync/engine";
import {
  type ExerciseCategory,
  MACHINE_TEXT_MAX,
  MUSCLES,
  type Muscle,
  PULLEY_LABELS,
  PULLEY_TYPES,
  type PulleyType,
  applyExerciseEdit,
  cleanMachineText,
  exerciseCategoryOf,
  muscleTagsError,
  normalizeVideoUrl,
  pickTarget,
  slugify,
  targetsAfterGroupEdit,
  targetsToSave,
  uuidv7,
  withoutPrimary,
} from "@jim/core";
import { useLiveQuery } from "dexie-react-hooks";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

const TRACKING_TYPES = [
  "weight_reps",
  "time",
  "distance",
  "bodyweight",
  "weighted_bodyweight",
  "distance_time",
] as const;

// Warm-ups/stretches are only ever logged for reps or for time (issue #59).
const WARMUP_TRACKING_TYPES = ["bodyweight", "time"] as const;

// Cardio is logged for distance and/or time (issue #423).
const CARDIO_TRACKING_TYPES = ["distance_time", "time", "distance"] as const;

const CARDIO_TRACKING_LABELS: Record<(typeof CARDIO_TRACKING_TYPES)[number], string> = {
  distance_time: "distance and time",
  time: "time",
  distance: "distance",
};

function defaultTrackingType(category: ExerciseCategory): (typeof TRACKING_TYPES)[number] {
  if (category === "warmup") return "bodyweight";
  if (category === "cardio") return "distance_time";
  return "weight_reps";
}

interface Props {
  userId: string;
  mode: "new" | "edit";
  exerciseId?: string;
  /**
   * Embedded use (issue #169): the exercise picker opens this form in place
   * to create an exercise without leaving the routine or workout. When set,
   * saving hands the new row back instead of navigating to its page.
   */
  onSaved?: (exercise: ExerciseRow) => void;
  onCancel?: () => void;
  initialName?: string;
  initialCategory?: ExerciseCategory;
}

export function ExerciseForm({
  userId,
  mode,
  exerciseId,
  onSaved,
  onCancel,
  initialName = "",
  initialCategory = "strength",
}: Props) {
  const router = useRouter();
  const existing = useLiveQuery(
    () => (exerciseId ? db.exercises.get(exerciseId) : undefined),
    [exerciseId],
  );

  const [name, setName] = useState(initialName);
  const [equipment, setEquipment] = useState("");
  const [category, setCategory] = useState<ExerciseCategory>(initialCategory);
  const [trackingType, setTrackingType] = useState<(typeof TRACKING_TYPES)[number]>(
    defaultTrackingType(initialCategory),
  );
  const [primaryMuscles, setPrimaryMuscles] = useState<Muscle[]>([]);
  const [secondaryMuscles, setSecondaryMuscles] = useState<Muscle[]>([]);
  const [muscleError, setMuscleError] = useState<string | null>(null);
  // Muscle detail (issue #879): the tree picker's picks, at any depth.
  const [primaryTargets, setPrimaryTargets] = useState<string[]>([]);
  const [secondaryTargets, setSecondaryTargets] = useState<string[]>([]);
  const [instructionsText, setInstructionsText] = useState("");
  const [videoUrlText, setVideoUrlText] = useState("");
  const [machineBrand, setMachineBrand] = useState("");
  const [machineModel, setMachineModel] = useState("");
  const [pulleyType, setPulleyType] = useState<PulleyType | null>(null);
  const [gymId, setGymId] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const gymRows = useLiveQuery(() => db.gyms.toArray(), []);
  const settings = useLiveQuery(() => db.settings.get("me"), []) ?? DEFAULT_SETTINGS;
  const muscleDetail = showsMuscleDetail(settings);
  const gyms = sortGyms(gymRows ?? []);

  // Populate the form once the existing row loads (edit mode). Seed it once,
  // so a sync landing mid-edit can't replace what's being picked (#518).
  const seededFrom = useRef<string | null>(null);
  useEffect(() => {
    if (!existing || seededFrom.current === existing.id) return;
    seededFrom.current = existing.id;
    setName(existing.name);
    setEquipment(existing.equipment ?? "");
    setCategory(exerciseCategoryOf(existing));
    setTrackingType(existing.trackingType);
    setPrimaryMuscles([...existing.primaryMuscles]);
    setSecondaryMuscles([...existing.secondaryMuscles]);
    const tagged =
      (existing.primaryTargets?.length ?? 0) + (existing.secondaryTargets?.length ?? 0) > 0;
    setPrimaryTargets([...(tagged ? (existing.primaryTargets ?? []) : existing.primaryMuscles)]);
    setSecondaryTargets([
      ...(tagged ? (existing.secondaryTargets ?? []) : existing.secondaryMuscles),
    ]);
    setInstructionsText(existing.instructions.join("\n"));
    setVideoUrlText(existing.videoUrl ?? "");
    setMachineBrand(existing.machineBrand ?? "");
    setMachineModel(existing.machineModel ?? "");
    setPulleyType(existing.pulleyType ?? null);
    setGymId(existing.gymId ?? "");
  }, [existing]);

  const trackingOptionsFor = (next: ExerciseCategory): readonly string[] =>
    next === "warmup"
      ? WARMUP_TRACKING_TYPES
      : next === "cardio"
        ? CARDIO_TRACKING_TYPES
        : TRACKING_TYPES;

  function handleCategoryChange(next: ExerciseCategory) {
    setCategory(next);
    if (!trackingOptionsFor(next).includes(trackingType)) {
      setTrackingType(defaultTrackingType(next));
    }
  }

  const trackingOptions = trackingOptionsFor(
    category,
  ) as readonly (typeof TRACKING_TYPES)[number][];

  function trackingLabel(t: (typeof TRACKING_TYPES)[number]): string {
    if (category === "warmup") return t === "time" ? "time" : "reps";
    if (category === "cardio") {
      return CARDIO_TRACKING_LABELS[t as keyof typeof CARDIO_TRACKING_LABELS] ?? t;
    }
    return t.replace(/_/g, " ");
  }

  // A muscle is primary or secondary, not both (issue #643): picking it in
  // one list takes it out of the other.
  function togglePrimary(muscle: Muscle) {
    if (primaryMuscles.includes(muscle)) {
      setPrimaryMuscles(primaryMuscles.filter((m) => m !== muscle));
      return;
    }
    setPrimaryMuscles([...primaryMuscles, muscle]);
    setSecondaryMuscles(secondaryMuscles.filter((m) => m !== muscle));
    setMuscleError(null);
  }

  function toggleSecondary(muscle: Muscle) {
    if (secondaryMuscles.includes(muscle)) {
      setSecondaryMuscles(secondaryMuscles.filter((m) => m !== muscle));
      return;
    }
    setSecondaryMuscles([...secondaryMuscles, muscle]);
    setPrimaryMuscles(primaryMuscles.filter((m) => m !== muscle));
  }

  function pickPrimary(id: string) {
    const next = pickTarget(primaryTargets, secondaryTargets, id);
    setPrimaryTargets(next.picked);
    setSecondaryTargets(next.other);
    setMuscleError(null);
  }

  function pickSecondary(id: string) {
    const next = pickTarget(secondaryTargets, primaryTargets, id);
    setSecondaryTargets(next.picked);
    setPrimaryTargets(next.other);
  }

  /** The muscle tags to save: the tree picker's when it shows, the groups otherwise. */
  function muscleTags() {
    if (muscleDetail) return targetsToSave(primaryTargets, secondaryTargets);
    return {
      primaryMuscles,
      secondaryMuscles: withoutPrimary(secondaryMuscles, primaryMuscles),
    };
  }

  // A failed save frees the button and says so instead of sticking on
  // "Saving…" (issue #517); on success the page navigates away.
  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!name.trim()) return;
    // An untagged strength exercise counts toward no muscle's volume (#643).
    const tagsError = muscleTagsError(category, muscleTags().primaryMuscles);
    setMuscleError(tagsError);
    if (tagsError) return;
    setSaving(true);
    setSaveError(null);
    try {
      await save();
    } catch {
      setSaving(false);
      setSaveError("Couldn't save. Try again.");
    }
  }

  async function save() {
    const deviceId = await getDeviceId();
    const now = new Date();
    const instructions = instructionsText
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
    const videoUrl = normalizeVideoUrl(videoUrlText);
    // A gym deleted since it was picked reads as no gym (issue #451).
    const machine = {
      machineBrand: cleanMachineText(machineBrand),
      machineModel: cleanMachineText(machineModel),
      pulleyType,
      gymId: gyms.some((gym) => gym.id === gymId) ? gymId : null,
    };

    let entity: ExerciseRow;

    if (mode === "new" || !existing) {
      entity = {
        id: uuidv7(),
        ownerId: userId,
        slug: slugify(name),
        name,
        aliases: [],
        primaryTargets: [],
        secondaryTargets: [],
        ...muscleTags(),
        equipment: equipment.trim() || null,
        mechanic: null,
        force: null,
        level: null,
        trackingType,
        category,
        instructions,
        imageUrls: [],
        videoUrl,
        ...machine,
        isArchived: false,
        createdAt: now,
        updatedAt: now,
        deviceId,
        serverSeq: 0,
      };
    } else {
      const { entity: applied } = applyExerciseEdit(
        existing,
        {
          name,
          equipment: equipment.trim() || null,
          trackingType,
          category,
          ...muscleTags(),
          ...(muscleDetail
            ? {}
            : targetsAfterGroupEdit(
                existing,
                primaryMuscles,
                withoutPrimary(secondaryMuscles, primaryMuscles),
              )),
          instructions,
          videoUrl,
          ...machine,
        },
        userId,
        uuidv7,
      );
      entity = { ...applied, updatedAt: now, deviceId };
    }

    await mutate("exercises", entity);
    if (onSaved) {
      onSaved(entity);
      return;
    }
    router.push(`/exercises/${entity.id}`);
  }

  async function handleToggleArchive() {
    if (!existing) return;
    setSaving(true);
    setSaveError(null);
    try {
      const deviceId = await getDeviceId();
      const { entity: applied } = applyExerciseEdit(
        existing,
        { isArchived: !existing.isArchived },
        userId,
        uuidv7,
      );
      const entity: ExerciseRow = { ...applied, updatedAt: new Date(), deviceId };
      await mutate("exercises", entity);
      router.push(`/exercises/${entity.id}`);
    } catch {
      setSaving(false);
      setSaveError("Couldn't save. Try again.");
    }
  }

  if (mode === "edit" && existing === undefined) {
    return (
      <main className="flex flex-1 items-center justify-center">
        <LoadingText />
      </main>
    );
  }

  const Container = onSaved ? "div" : "main";

  return (
    <Container className="flex flex-1 flex-col gap-4 px-4 py-4">
      {/* As its own page; inside the exercise picker it has "Back" instead. */}
      {!onCancel && !onSaved && (
        <div className="self-start">
          {mode === "edit" && exerciseId ? (
            <BackLink href={`/exercises/${exerciseId}`} label="exercise" />
          ) : (
            <BackLink href="/exercises" label="Exercises" />
          )}
        </div>
      )}
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-xl font-semibold">
          {mode === "new" ? "New exercise" : "Edit exercise"}
        </h1>
        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            aria-label="Back"
            className="flex min-h-11 min-w-11 items-center justify-center"
          >
            <ChevronLeft className="h-6 w-6" strokeWidth={1.75} aria-hidden="true" />
          </button>
        )}
      </div>

      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        <label className="flex flex-col gap-1 text-sm font-medium">
          Name
          <input
            type="text"
            required
            value={name}
            onChange={(event) => setName(event.target.value)}
            className="rounded-lg border border-zinc-300 bg-white px-4 py-3 text-base font-normal text-zinc-950 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-50"
          />
        </label>

        <label className="flex flex-col gap-1 text-sm font-medium">
          Equipment
          <input
            type="text"
            value={equipment}
            onChange={(event) => setEquipment(event.target.value)}
            placeholder="barbell, dumbbell, body only…"
            className="rounded-lg border border-zinc-300 bg-white px-4 py-3 text-base font-normal text-zinc-950 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-50"
          />
        </label>

        <fieldset className="flex flex-col gap-3">
          <legend className="text-sm font-medium">Machine details (optional)</legend>
          <div className="flex gap-2">
            <label className="flex min-w-0 flex-1 flex-col gap-1 text-xs font-medium">
              Make
              <input
                type="text"
                value={machineBrand}
                maxLength={MACHINE_TEXT_MAX}
                onChange={(event) => setMachineBrand(event.target.value)}
                placeholder="Hammer Strength"
                className="min-w-0 rounded-lg border border-zinc-300 bg-white px-4 py-3 text-base font-normal text-zinc-950 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-50"
              />
            </label>
            <label className="flex min-w-0 flex-1 flex-col gap-1 text-xs font-medium">
              Model
              <input
                type="text"
                value={machineModel}
                maxLength={MACHINE_TEXT_MAX}
                onChange={(event) => setMachineModel(event.target.value)}
                placeholder="Iso-Lateral Row"
                className="min-w-0 rounded-lg border border-zinc-300 bg-white px-4 py-3 text-base font-normal text-zinc-950 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-50"
              />
            </label>
          </div>
          <div className="flex flex-col gap-1 text-xs font-medium">
            Pulley
            <fieldset className="grid grid-cols-3 gap-2" aria-label="Pulley">
              {([null, ...PULLEY_TYPES] as const).map((option) => (
                <button
                  key={option ?? "none"}
                  type="button"
                  onClick={() => setPulleyType(option)}
                  aria-pressed={pulleyType === option}
                  className={`flex min-h-11 min-w-0 items-center justify-center rounded-lg border px-2 text-sm font-medium ${
                    pulleyType === option
                      ? "border-accent bg-accent text-accent-foreground"
                      : "border-zinc-300 text-zinc-700 dark:border-zinc-700 dark:text-zinc-300"
                  }`}
                >
                  {option ? PULLEY_LABELS[option].replace(" pulley", "") : "N/A"}
                </button>
              ))}
            </fieldset>
          </div>
          <label className="flex flex-col gap-1 text-xs font-medium">
            Gym
            <select
              value={gyms.some((gym) => gym.id === gymId) ? gymId : ""}
              onChange={(event) => setGymId(event.target.value)}
              className="rounded-lg border border-zinc-300 bg-white px-3 py-2 text-base font-normal text-zinc-950 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-50"
            >
              <option value="">Any gym</option>
              {gyms.map((gym) => (
                <option key={gym.id} value={gym.id}>
                  {gym.name}
                </option>
              ))}
            </select>
            <span className="text-xs font-normal text-zinc-500 dark:text-zinc-500">
              {gyms.length === 0 ? (
                <>
                  Add your gyms in {/* Embedded in the picker, a link would leave the workout. */}
                  {onSaved ? (
                    "Settings → Gyms"
                  ) : (
                    <Link href="/profile/settings/gyms" className="underline underline-offset-4">
                      Settings → Gyms
                    </Link>
                  )}{" "}
                  to tie this machine to one.
                </>
              ) : (
                "Which gym this machine is at, so loads on different machines stay apart."
              )}
            </span>
          </label>
        </fieldset>

        <label className="flex flex-col gap-1 text-sm font-medium">
          Type
          <select
            value={category}
            onChange={(event) => handleCategoryChange(event.target.value as ExerciseCategory)}
            className="rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm font-normal text-zinc-950 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-50"
          >
            <option value="strength">Strength</option>
            <option value="warmup">Warm-up / stretch</option>
            <option value="cardio">Cardio</option>
          </select>
          {category === "warmup" && (
            <span className="text-xs font-normal text-zinc-500 dark:text-zinc-500">
              Logged for reps or time, and tracked by how often you do it rather than for PRs.
            </span>
          )}
          {category === "cardio" && (
            <span className="text-xs font-normal text-zinc-500 dark:text-zinc-500">
              Logged for distance and/or time, with records for longest distance, longest time and
              fastest pace. Doesn't count toward muscle volume.
            </span>
          )}
        </label>

        <label className="flex flex-col gap-1 text-sm font-medium">
          Tracking
          <select
            value={trackingType}
            onChange={(event) => setTrackingType(event.target.value as typeof trackingType)}
            className="rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm font-normal text-zinc-950 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-50"
          >
            {trackingOptions.map((t) => (
              <option key={t} value={t}>
                {trackingLabel(t)}
              </option>
            ))}
          </select>
        </label>

        {muscleDetail ? (
          <>
            <MuscleTreePicker
              legend="Primary muscles"
              hint="Each set counts as a full set for these muscles."
              picked={primaryTargets}
              onPick={pickPrimary}
            />
            <MuscleTreePicker
              legend="Secondary muscles"
              hint="Muscles that help out. Each set counts as half a set for these."
              picked={secondaryTargets}
              onPick={pickSecondary}
            />
          </>
        ) : (
          <>
            <MusclePicker
              legend="Primary muscles"
              hint="Each set counts as a full set for these muscles."
              selected={primaryMuscles}
              onToggle={togglePrimary}
            />
            <MusclePicker
              legend="Secondary muscles"
              hint="Muscles that help out. Each set counts as half a set for these."
              selected={secondaryMuscles}
              onToggle={toggleSecondary}
            />
          </>
        )}

        <label className="flex flex-col gap-1 text-sm font-medium">
          Instructions (one step per line)
          <textarea
            value={instructionsText}
            onChange={(event) => setInstructionsText(event.target.value)}
            rows={5}
            className="rounded-lg border border-zinc-300 bg-white px-4 py-3 text-base font-normal text-zinc-950 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-50"
          />
        </label>

        <label className="flex flex-col gap-1 text-sm font-medium">
          Demo video link
          <input
            type="url"
            inputMode="url"
            value={videoUrlText}
            onChange={(event) => setVideoUrlText(event.target.value)}
            placeholder="https://youtube.com/…"
            className="rounded-lg border border-zinc-300 bg-white px-4 py-3 text-base font-normal text-zinc-950 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-50"
          />
          <span className="text-xs font-normal text-zinc-500 dark:text-zinc-500">
            Optional. Without one, the exercise links to a YouTube search for its form.
          </span>
        </label>

        <button
          type="submit"
          disabled={saving}
          className="rounded-lg bg-accent px-4 py-3 text-base font-medium text-accent-foreground disabled:opacity-50"
        >
          {saving ? "Saving…" : "Save"}
        </button>

        {muscleError && (
          <p role="alert" className="allow-pwa-select text-sm text-red-600 dark:text-red-500">
            {muscleError}
          </p>
        )}

        {saveError && (
          <p role="alert" className="allow-pwa-select text-sm text-red-600 dark:text-red-500">
            {saveError}
          </p>
        )}

        {mode === "edit" && existing && (
          <button
            type="button"
            onClick={handleToggleArchive}
            disabled={saving}
            className="rounded-lg border border-zinc-300 px-4 py-3 text-base font-medium text-zinc-950 disabled:opacity-50 dark:border-zinc-700 dark:text-zinc-50"
          >
            {existing.isArchived ? "Unarchive" : "Archive"}
          </button>
        )}
      </form>
    </Container>
  );
}

function MusclePicker({
  legend,
  hint,
  selected,
  onToggle,
}: {
  legend: string;
  hint: string;
  selected: readonly Muscle[];
  onToggle: (muscle: Muscle) => void;
}) {
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="text-sm font-medium">{legend}</legend>
      <span className="text-xs font-normal text-zinc-500 dark:text-zinc-500">{hint}</span>
      <div className="flex flex-wrap gap-2">
        {MUSCLES.map((muscle) => {
          const active = selected.includes(muscle);
          return (
            <button
              key={muscle}
              type="button"
              onClick={() => onToggle(muscle)}
              aria-pressed={active}
              className={`min-h-11 rounded-full border px-3 py-1.5 text-sm ${
                active
                  ? "border-accent bg-accent text-accent-foreground"
                  : "border-zinc-300 text-zinc-700 dark:border-zinc-700 dark:text-zinc-300"
              }`}
            >
              {muscle}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}
