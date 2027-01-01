"use client";

import { Sparkles } from "@/components/icons/solar";
import { FLOATING_BUTTON, PAGE_BODY, PageHeader } from "@/components/page-header";
import { SETTINGS_GROUP, SETTINGS_ROW } from "@/components/profile/settings-rows";
import { SWITCH_CLASS } from "@/components/switch-class";
import { mutate } from "@/lib/db/mutate";
import { type RoutineRow, db } from "@/lib/db/schema";
import { pairWarmup } from "@/lib/programs/pair-warmup";
import { type ScheduleItem, fillWeekdays, saveSchedule } from "@/lib/programs/schedule";
import { setActiveProgram } from "@/lib/programs/set-active";
import { addWarmupTemplate } from "@/lib/routines/warmup-templates";
import { DEFAULT_SETTINGS } from "@/lib/settings";
import { getDeviceId } from "@/lib/sync/engine";
import {
  DEFAULT_DPR_GOAL,
  type DprGoal,
  type ProgramMode,
  WARMUP_TEMPLATES,
  uuidv7,
} from "@jim/core";
import { useLiveQuery } from "dexie-react-hooks";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import {
  GoalRow,
  ModePicker,
  PROGRAM_NAME_INPUT,
  PROGRAM_NOTES_INPUT,
  WeeksPicker,
} from "./program-fields";
import { ScheduleEditor } from "./schedule-editor";

/**
 * New program on one page (#1023): its name, the schedule itself, then its
 * length and settings. Nothing is saved until Create program, except a routine
 * named in the day sheet, which is the lifter's own from then on.
 */
export function ProgramForm({ userId }: { userId: string }) {
  const router = useRouter();
  const settings = useLiveQuery(() => db.settings.get("me"), []) ?? DEFAULT_SETTINGS;

  // Fixed for the page, so trying again after a failed save finishes the same program.
  const [programId] = useState(uuidv7);
  const [name, setName] = useState("");
  const [mode, setMode] = useState<ProgramMode>("weekly");
  const [items, setItems] = useState<ScheduleItem[]>([]);
  // Warm-ups are linked to the routine itself, so they wait for Create too.
  const [warmups, setWarmups] = useState<ReadonlyMap<string, string>>(new Map());
  const [durationWeeks, setDurationWeeks] = useState<number | null>(null);
  const [dprGoal, setDprGoal] = useState<DprGoal>(DEFAULT_DPR_GOAL);
  const [active, setActive] = useState(true);
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const savingRef = useRef(false);
  // What an earlier try already saved, so trying again doesn't add it twice.
  const pairedRef = useRef(new Set<string>());
  const templateRef = useRef(new Map<string, string>());

  function changeMode(next: ProgramMode) {
    setMode(next);
    if (next === "weekly") setItems(fillWeekdays);
  }

  async function handleCreate() {
    if (savingRef.current) return;
    if (!name.trim()) {
      setError("Name the program first.");
      nameRef.current?.focus();
      return;
    }
    savingRef.current = true;
    setSaving(true);
    setError(null);
    try {
      await save();
      // Replace, so Back skips the spent New form.
      router.replace(`/routines/programs/${programId}`);
    } catch {
      savingRef.current = false;
      setSaving(false);
      setError("Couldn't save. Try again.");
    }
  }

  async function save() {
    const now = new Date();
    await mutate("programs", {
      id: programId,
      userId,
      name: name.trim(),
      mode,
      isActive: false,
      notes: notes.trim() || null,
      position: await db.programs.count(),
      durationWeeks,
      dprGoal,
      activatedAt: null,
      createdAt: now,
      updatedAt: now,
      deviceId: await getDeviceId(),
      deletedAt: null,
      serverSeq: 0,
    });
    await saveSchedule({ id: programId, userId }, () => items);
    for (const [routineId, choice] of warmups) {
      // Already linked by a try that failed later on.
      if (pairedRef.current.has(routineId)) continue;
      if (!items.some((item) => item.routineId === routineId)) continue;
      const routine = await db.routines.get(routineId);
      if (routine && !routine.deletedAt) {
        await pairWarmup(userId, routine, await savedWarmup(choice));
      }
      pairedRef.current.add(routineId);
    }
    if (active) await setActiveProgram(programId);
  }

  /** A built-in template becomes one warm-up routine, shared by every routine that picked it. */
  async function savedWarmup(choice: string): Promise<string> {
    if (!choice.startsWith("template:")) return choice;
    const known = templateRef.current.get(choice);
    if (known) return known;
    const template = WARMUP_TEMPLATES.find((t) => `template:${t.key}` === choice);
    if (!template) return "";
    const saved = `routine:${(await addWarmupTemplate(userId, template)).routineId}`;
    templateRef.current.set(choice, saved);
    return saved;
  }

  return (
    <main className="flex flex-1 flex-col">
      <PageHeader
        back={{ href: "/routines", label: "Plan" }}
        actions={
          <Link
            href="/routines/programs/generate"
            data-ripple
            aria-label="Build me one"
            className={FLOATING_BUTTON}
          >
            <Sparkles className="h-6 w-6" strokeWidth={1.75} aria-hidden="true" />
          </Link>
        }
      />
      <h1 className="sr-only">New program</h1>
      {/* Not a <form>: React bubbles a submit out of the day sheet's portal, so
          adding a routine there would create the program too. */}
      <div className={PAGE_BODY}>
        <input
          ref={nameRef}
          type="text"
          aria-label="Program name"
          placeholder="Program name"
          autoComplete="off"
          enterKeyHint="done"
          value={name}
          onChange={(event) => {
            setName(event.target.value);
            setError(null);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.currentTarget.blur();
          }}
          className={PROGRAM_NAME_INPUT}
        />

        <div className="flex flex-col gap-3">
          <ModePicker value={mode} onChange={changeMode} />
          <ScheduleEditor
            userId={userId}
            mode={mode}
            items={items}
            onEdit={async (edit) => setItems(edit)}
            warmupOverrides={warmups}
            onWarmupChange={async (routine: RoutineRow, choice) => {
              pairedRef.current.delete(routine.id);
              setWarmups((current) => new Map(current).set(routine.id, choice));
            }}
          />
        </div>

        <WeeksPicker value={durationWeeks} onChange={setDurationWeeks} />

        <div className={SETTINGS_GROUP}>
          <label className={SETTINGS_ROW}>
            <span className="min-w-0 flex-1">Make current program</span>
            <input
              type="checkbox"
              role="switch"
              aria-checked={active}
              checked={active}
              onChange={(event) => setActive(event.target.checked)}
              className={SWITCH_CLASS}
            />
          </label>
          {settings.dprEnabled && <GoalRow value={dprGoal} onChange={setDprGoal} />}
          <div className="px-4 py-3">
            <textarea
              aria-label="Notes"
              placeholder="Notes"
              rows={2}
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              className={PROGRAM_NOTES_INPUT}
            />
          </div>
        </div>

        {error && (
          <p role="alert" className="allow-pwa-select px-1 text-sm text-red-600 dark:text-red-500">
            {error}
          </p>
        )}
        <button
          type="button"
          onClick={() => void handleCreate()}
          disabled={saving}
          className="press min-h-13 rounded-full bg-accent px-4 text-[17px] font-semibold text-accent-foreground disabled:opacity-50"
        >
          {saving ? "Creating…" : "Create program"}
        </button>
      </div>
    </main>
  );
}
