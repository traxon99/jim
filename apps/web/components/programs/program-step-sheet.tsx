"use client";

import { FloatingCard } from "@/components/floating-card";
import { SheetClose } from "@/components/garmin/sheet-close";
import { Check, Moon, Plus } from "@/components/icons/solar";
import { RoutineIconTile } from "@/components/routines/routine-icon";
import { WarmupOptions } from "@/components/routines/warmup-options";
import { type RoutineRow, db } from "@/lib/db/schema";
import type { ScheduleItem, ScheduleSlot } from "@/lib/programs/schedule";
import { WEEKDAY_NAMES } from "@/lib/programs/weekdays";
import { useKeepScrollOnKeyboard } from "@/lib/pwa/use-keep-scroll-on-keyboard";
import { type ProgramMode, isWarmupRoutine } from "@jim/core";
import { useLiveQuery } from "dexie-react-hooks";
import { type ReactNode, useId, useRef, useState } from "react";
import { SelectRow } from "./program-fields";

interface Props {
  slot: ScheduleSlot;
  mode: ProgramMode;
  steps: readonly ScheduleItem[];
  weekdayOrder: readonly number[];
  routines: readonly RoutineRow[];
  warmupRoutines: RoutineRow[];
  routineById: ReadonlyMap<string, RoutineRow>;
  /** A routine's warm-up as `WarmupOptions` encodes it. */
  warmupChoice: (routine: RoutineRow) => string;
  error: string | null;
  onPick: (routineId: string | null) => void;
  onRemove: () => Promise<boolean>;
  onMove: (weekday: number | null) => void;
  onWarmupChange: (routine: RoutineRow, choice: string) => void;
  /** False when it didn't save. */
  onCreate: (name: string) => Promise<boolean>;
  onClose: () => void;
}

const PICK_ROW = "flex min-h-13 w-full items-center gap-3 rounded-row px-2.5 text-left text-base";

/**
 * What a program does on one day (#1023): its routine, a rest day or a new
 * routine, then that routine's warm-up. Picks save straight away and the sheet
 * stays open, since the warm-up belongs to the routine just picked.
 */
export function ProgramStepSheet({
  slot,
  mode,
  steps,
  weekdayOrder,
  routines,
  warmupRoutines,
  routineById,
  warmupChoice,
  error,
  onPick,
  onRemove,
  onMove,
  onWarmupChange,
  onCreate,
  onClose,
}: Props) {
  const titleId = useId();
  const weekly = mode === "weekly";
  const index = steps.findIndex((item) => item.id === slot.id);
  const step = steps[index];
  const routine = step?.routineId ? routineById.get(step.routineId) : undefined;
  const weekday = step ? step.weekday : slot.weekday;
  const sharesDay =
    weekly &&
    weekday !== null &&
    steps.some((item) => item.id !== slot.id && item.routineId && item.weekday === weekday);
  const title = weekly
    ? weekday === null
      ? (routine?.name ?? "No day")
      : WEEKDAY_NAMES[weekday]
    : `Day ${(index === -1 ? steps.length : index) + 1}`;

  const exerciseCounts = useLiveQuery(async () => {
    const counts = new Map<string, number>();
    for (const row of await db.routineExercises.toArray()) {
      if (!row.deletedAt) counts.set(row.routineId, (counts.get(row.routineId) ?? 0) + 1);
    }
    return counts;
  }, []);

  /** "4 exercises · Mon, Thu" */
  function detail(id: string): string {
    const count = exerciseCounts?.get(id) ?? 0;
    const days = weekly
      ? weekdayOrder.filter((day) =>
          steps.some(
            (item) => item.id !== slot.id && item.routineId === id && item.weekday === day,
          ),
        )
      : [];
    return [
      `${count} ${count === 1 ? "exercise" : "exercises"}`,
      days.map((day) => WEEKDAY_NAMES[day]?.slice(0, 3)).join(", "),
    ]
      .filter(Boolean)
      .join(" · ");
  }

  return (
    <FloatingCard labelledBy={titleId} onClose={onClose} anchor="bottom">
      {(close) => (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex shrink-0 touch-none items-center justify-between gap-3 px-[22px] pt-5 pb-2">
            <h2
              id={titleId}
              className="min-w-0 truncate text-xl leading-tight font-bold tracking-[-0.01em]"
            >
              {title}
            </h2>
            <SheetClose onClick={close} />
          </div>

          <PickList>
            {routines.map((option) => (
              <li key={option.id}>
                <PickRow
                  selected={option.id === step?.routineId}
                  icon={<RoutineIconTile shape={option.iconShape} color={option.iconColor} />}
                  label={option.name}
                  detail={detail(option.id)}
                  onClick={() => onPick(option.id)}
                />
              </li>
            ))}
            <li>
              <PickRow
                selected={
                  weekly ? !step?.routineId && !sharesDay : step !== undefined && !step.routineId
                }
                icon={
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center">
                    <Moon className="h-5 w-5" strokeWidth={1.75} aria-hidden="true" />
                  </span>
                }
                // Another workout keeps the day, so this only takes one off it.
                label={sharesDay ? "Take off this day" : "Rest"}
                onClick={() => {
                  if (!sharesDay) return onPick(null);
                  if (!confirm(`Take ${routine?.name ?? "this workout"} off ${title}?`)) return;
                  onPick(null);
                  close();
                }}
              />
            </li>
            <li>
              <NewRoutineRow onCreate={onCreate} />
            </li>
          </PickList>

          <div className="flex shrink-0 flex-col divide-y divide-zinc-200/80 border-zinc-200/80 pb-2 not-empty:border-t dark:divide-zinc-800 dark:border-zinc-800">
            {error && (
              <p role="alert" className="px-[22px] py-2 text-sm text-red-600 dark:text-red-500">
                {error}
              </p>
            )}
            {weekly && routine && (
              <SelectRow
                label="Day"
                value={weekday === null ? "" : String(weekday)}
                onChange={(day) => onMove(day === "" ? null : Number(day))}
                className="px-[22px]"
              >
                <option value="">No day</option>
                {weekdayOrder.map((day) => (
                  <option key={day} value={day}>
                    {WEEKDAY_NAMES[day]}
                  </option>
                ))}
              </SelectRow>
            )}
            {routine && !isWarmupRoutine(routine) && (
              <SelectRow
                label="Warm-up"
                ariaLabel={`Warm-up for ${routine.name}`}
                value={warmupChoice(routine)}
                onChange={(choice) => onWarmupChange(routine, choice)}
                className="px-[22px]"
              >
                <WarmupOptions warmupRoutines={warmupRoutines} />
              </SelectRow>
            )}
            {!weekly && step && (
              <button
                type="button"
                onClick={() => {
                  if (!confirm(`Remove ${routine?.name ?? "this rest day"} from the program?`))
                    return;
                  void onRemove();
                  close();
                }}
                className="min-h-12 px-[22px] text-left text-base text-red-600 dark:text-red-500"
              >
                Remove
              </button>
            )}
          </div>
        </div>
      )}
    </FloatingCard>
  );
}

/** The sheet's scroller. Its own component, so the ref is there once the card mounts. */
function PickList({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLUListElement>(null);
  useKeepScrollOnKeyboard(ref);
  return (
    <ul ref={ref} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-1">
      {children}
    </ul>
  );
}

function PickRow({
  selected,
  icon,
  label,
  detail,
  onClick,
}: {
  selected: boolean;
  icon: ReactNode;
  label: string;
  detail?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={`${PICK_ROW} ${selected ? "bg-zinc-900/[0.05] dark:bg-white/[0.07]" : ""}`}
    >
      {icon}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate font-medium">{label}</span>
        {detail && (
          <span className="truncate text-xs text-zinc-500 dark:text-zinc-500">{detail}</span>
        )}
      </span>
      {selected && (
        <Check className="h-[18px] w-[18px] shrink-0" strokeWidth={2.25} aria-hidden="true" />
      )}
    </button>
  );
}

/** Names an empty routine right here; its exercises are added from Plan later. */
function NewRoutineRow({ onCreate }: { onCreate: (name: string) => Promise<boolean> }) {
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");
  // A ref, so a second tap in the same frame can't add the routine twice (#491).
  const busy = useRef(false);

  const tile = (
    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-control bg-zinc-900/[0.06] dark:bg-white/10">
      <Plus className="h-[18px] w-[18px]" strokeWidth={1.75} aria-hidden="true" />
    </span>
  );
  if (!naming) {
    return (
      <button type="button" onClick={() => setNaming(true)} className={PICK_ROW}>
        {tile}
        <span className="font-medium">New routine</span>
      </button>
    );
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy.current || !name.trim()) return;
    busy.current = true;
    try {
      if (!(await onCreate(name))) return;
      setName("");
      setNaming(false);
    } finally {
      busy.current = false;
    }
  }

  return (
    <form onSubmit={(event) => void submit(event)} className={PICK_ROW}>
      {tile}
      <input
        type="text"
        // biome-ignore lint/a11y/noAutofocus: opened by the tap that asked to type a name
        autoFocus
        aria-label="New routine name"
        placeholder="New routine"
        value={name}
        onChange={(event) => setName(event.target.value)}
        enterKeyHint="done"
        className="min-h-11 min-w-0 flex-1 bg-transparent text-base font-medium outline-none placeholder:text-zinc-400"
      />
      <button
        type="submit"
        disabled={!name.trim()}
        className="min-h-11 shrink-0 rounded-control bg-accent px-3.5 text-sm font-semibold text-accent-foreground disabled:opacity-40"
      >
        Add
      </button>
    </form>
  );
}
