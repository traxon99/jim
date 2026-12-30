"use client";

import { Check, ChevronRight, Flame, GripVertical, Moon, Plus } from "@/components/icons/solar";
import { RoutineIconTile } from "@/components/routines/routine-icon";
import { type RoutineRow, db } from "@/lib/db/schema";
import {
  type ScheduleItem,
  type ScheduleSlot,
  assignSlot,
  moveToDay,
  removeStep,
  weekSchedule,
} from "@/lib/programs/schedule";
import { WEEKDAY_NAMES, weekdaysFrom } from "@/lib/programs/weekdays";
import { createRoutine } from "@/lib/routines/create-routine";
import { DEFAULT_SETTINGS } from "@/lib/settings";
import { DndContext, type DragEndEvent, PointerSensor, useSensor, useSensors } from "@dnd-kit/core";
import { SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  type ProgramMode,
  WARMUP_TEMPLATES,
  isWarmupRoutine,
  reorderRoutineExercises,
  uuidv7,
} from "@jim/core";
import { useLiveQuery } from "dexie-react-hooks";
import { type ReactNode, useCallback, useMemo, useRef, useState } from "react";
import { ProgramStepSheet } from "./program-step-sheet";

type Edit = (items: ScheduleItem[]) => ScheduleItem[];

interface Props {
  userId: string;
  mode: ProgramMode;
  items: readonly ScheduleItem[];
  onEdit: (edit: Edit) => Promise<void>;
  /** The routine's warm-up as `WarmupOptions` encodes it, when it isn't the saved one. */
  warmupOverrides?: ReadonlyMap<string, string>;
  onWarmupChange: (routine: RoutineRow, choice: string) => Promise<void>;
  /** The program being followed: where today is, and this week's finished steps. */
  progress?: { today: number; done: ReadonlySet<string>; nextItemId?: string };
}

const CARD = "surface flex flex-col px-4 py-1.5";
const ROW_LINE =
  "border-t border-zinc-900/10 first:border-t-transparent data-today:border-t-transparent dark:border-white/10 [[data-today]+&]:border-t-transparent";
const ADD_BUTTON =
  "press flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-control bg-zinc-900/[0.06] text-sm font-semibold dark:bg-white/10";

/**
 * A program's schedule, edited in place (#1023): a row per weekday, or the
 * steps in order with drag handles. Tapping one opens the sheet that picks its
 * routine and warm-up. New program edits a draft with it, the program page the
 * saved program.
 */
export function ScheduleEditor({
  userId,
  mode,
  items,
  onEdit,
  warmupOverrides,
  onWarmupChange,
  progress,
}: Props) {
  const settings = useLiveQuery(() => db.settings.get("me"), []) ?? DEFAULT_SETTINGS;
  // A one-off (issue #798) can't go in a program.
  const allRoutines = useLiveQuery(
    () => db.routines.filter((routine) => !routine.oneOff && !routine.deletedAt).toArray(),
    [],
  );
  const { routines, warmups, byId } = useMemo(() => {
    const sorted = [...(allRoutines ?? [])].sort((a, b) => a.name.localeCompare(b.name));
    return {
      routines: sorted.filter((routine) => !isWarmupRoutine(routine)),
      warmups: sorted.filter(isWarmupRoutine),
      byId: new Map(sorted.map((routine) => [routine.id, routine])),
    };
  }, [allRoutines]);

  const [slot, setSlot] = useState<ScheduleSlot | null>(null);
  const closeSheet = useCallback(() => setSlot(null), []);
  const [error, setError] = useState<string | null>(null);

  // A new routine that saved but didn't make it into the program, for the next try.
  const created = useRef<{ name: string; id: string } | null>(null);

  /** Runs a save and says whether it worked; a failure shows under the card or in the sheet. */
  async function guard(action: () => Promise<void>): Promise<boolean> {
    try {
      await action();
      setError(null);
      return true;
    } catch {
      setError("Couldn't save. Try again.");
      return false;
    }
  }
  const edit = (change: Edit) => guard(() => onEdit(change));

  // A step whose routine was deleted drops out of the program.
  const steps = items
    .filter((item) => item.routineId === null || byId.has(item.routineId))
    .sort((a, b) => a.position - b.position);
  const weekdayOrder = weekdaysFrom(settings.weekStart);

  function warmupChoice(routine: RoutineRow): string {
    const override = warmupOverrides?.get(routine.id);
    if (override !== undefined) return override;
    const id = routine.warmupRoutineId;
    return id && byId.has(id) ? `routine:${id}` : "";
  }
  function warmupName(routine: RoutineRow): string | undefined {
    const [kind, id = ""] = warmupChoice(routine).split(":");
    if (kind === "template") return WARMUP_TEMPLATES.find((t) => t.key === id)?.name;
    return byId.get(id)?.name;
  }

  if (!allRoutines) return null;

  /** A step's icon, name and warm-up, the same in both layouts. */
  function stepContent(item: ScheduleItem | undefined): ReactNode {
    const routine = item?.routineId ? byId.get(item.routineId) : undefined;
    if (!routine) {
      return (
        <>
          <span aria-hidden="true" className="flex h-8 w-8 shrink-0 items-center justify-center">
            <Moon className="h-5 w-5 text-zinc-400 dark:text-zinc-600" strokeWidth={1.75} />
          </span>
          <span className="min-w-0 flex-1 truncate text-zinc-500 dark:text-zinc-500">Rest</span>
        </>
      );
    }
    const warmup = warmupName(routine);
    return (
      <>
        <RoutineIconTile shape={routine.iconShape} color={routine.iconColor} />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate font-medium tracking-[-0.012em]">{routine.name}</span>
          {(warmup || isWarmupRoutine(routine)) && (
            <span className="flex min-w-0 items-center gap-1 text-xs text-zinc-500 dark:text-zinc-500">
              <Flame className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
              <span className="truncate">{warmup ?? "Warm-up · skipped"}</span>
            </span>
          )}
        </span>
      </>
    );
  }

  const openStep = (item: ScheduleItem) => setSlot({ id: item.id, weekday: item.weekday });
  const { days, unscheduled } = weekSchedule(steps, weekdayOrder);

  return (
    <div className="flex flex-col gap-2">
      {mode === "weekly" ? (
        <ul aria-label="Week" className={CARD}>
          {[...days, ...(unscheduled.length > 0 ? [{ weekday: null, items: unscheduled }] : [])]
            // A day with two workouts gets a row for each.
            .flatMap(({ weekday, items: dayItems }) =>
              (dayItems.length > 0 ? dayItems : [undefined]).map((item, index) => ({
                weekday,
                item,
                first: index === 0,
              })),
            )
            .map(({ weekday, item, first }) => {
              const day = weekday === null ? "No day" : WEEKDAY_NAMES[weekday];
              const isToday = weekday !== null && progress?.today === weekday;
              const done = !!item && progress?.done.has(item.id) === true;
              const name = (item?.routineId && byId.get(item.routineId)?.name) || "Rest";
              return (
                <li key={item?.id ?? day} data-today={isToday || undefined} className={ROW_LINE}>
                  <button
                    type="button"
                    aria-haspopup="dialog"
                    aria-label={`${day}: ${name}${isToday ? ", today" : ""}${done ? ", done" : ""}`}
                    onClick={() => (item ? openStep(item) : setSlot({ id: uuidv7(), weekday }))}
                    className={`flex min-h-12 items-center gap-3 text-left text-base ${
                      isToday
                        ? "-mx-2.5 w-[calc(100%+20px)] rounded-row bg-zinc-900/[0.05] px-2.5 dark:bg-white/[0.07]"
                        : "w-full"
                    }`}
                  >
                    <span
                      className={`w-9 shrink-0 text-xs font-semibold tracking-[0.04em] uppercase ${
                        isToday ? "text-accent" : "text-zinc-500 dark:text-zinc-500"
                      }`}
                    >
                      {first && (weekday === null ? "–" : day.slice(0, 3))}
                    </span>
                    {stepContent(item)}
                    {done ? (
                      <Check
                        className="h-[18px] w-[18px] shrink-0 text-green-600 dark:text-green-500"
                        strokeWidth={2.6}
                        aria-hidden="true"
                      />
                    ) : isToday ? (
                      <span className="shrink-0 rounded-full bg-accent px-2 py-0.5 text-xs font-bold tracking-[0.05em] text-accent-foreground">
                        TODAY
                      </span>
                    ) : item ? (
                      <ChevronRight
                        className="h-[18px] w-[18px] shrink-0 text-zinc-400 dark:text-zinc-600"
                        strokeWidth={1.75}
                        aria-hidden="true"
                      />
                    ) : (
                      <Plus
                        className="h-[18px] w-[18px] shrink-0 text-zinc-400 dark:text-zinc-600"
                        strokeWidth={1.75}
                        aria-hidden="true"
                      />
                    )}
                  </button>
                </li>
              );
            })}
        </ul>
      ) : (
        <div className={CARD}>
          <StepList
            steps={steps}
            nextItemId={progress?.nextItemId}
            nameOf={(item) => (item.routineId && byId.get(item.routineId)?.name) || "Rest"}
            content={stepContent}
            onOpen={openStep}
            onReorder={(activeId, overId) =>
              void edit((all) => reorderRoutineExercises(all, activeId, overId))
            }
          />
          <div className="flex gap-2 pt-2.5 pb-2">
            <button
              type="button"
              aria-haspopup="dialog"
              onClick={() => setSlot({ id: uuidv7(), weekday: null })}
              className={ADD_BUTTON}
            >
              <Plus className="h-[18px] w-[18px]" strokeWidth={1.75} aria-hidden="true" />
              Routine
            </button>
            <button
              type="button"
              onClick={() => {
                const rest = { id: uuidv7(), weekday: null };
                void edit((all) => assignSlot(all, rest, null));
              }}
              className={ADD_BUTTON}
            >
              <Moon className="h-[18px] w-[18px]" strokeWidth={1.75} aria-hidden="true" />
              Rest day
            </button>
          </div>
        </div>
      )}

      {error && !slot && (
        <p role="alert" className="px-1 text-sm text-red-600 dark:text-red-500">
          {error}
        </p>
      )}

      {slot && (
        <ProgramStepSheet
          slot={slot}
          mode={mode}
          steps={steps}
          weekdayOrder={weekdayOrder}
          routines={routines}
          warmupRoutines={warmups}
          routineById={byId}
          warmupChoice={warmupChoice}
          error={error}
          onPick={(routineId) =>
            void edit((all) =>
              // A weekly rest day is a day with nothing on it.
              routineId === null && mode === "weekly"
                ? removeStep(all, slot.id)
                : assignSlot(all, slot, routineId),
            )
          }
          onRemove={() => edit((all) => removeStep(all, slot.id))}
          onMove={(weekday) => {
            setSlot({ ...slot, weekday });
            void edit((all) => moveToDay(all, slot.id, weekday));
          }}
          onWarmupChange={(routine, choice) => void guard(() => onWarmupChange(routine, choice))}
          onCreate={(name) =>
            guard(async () => {
              if (created.current?.name !== name) {
                created.current = { name, id: await createRoutine(userId, name) };
              }
              const routineId = created.current.id;
              await onEdit((all) => assignSlot(all, slot, routineId));
              created.current = null;
            })
          }
          onClose={closeSheet}
        />
      )}
    </div>
  );
}

function StepList({
  steps,
  nextItemId,
  nameOf,
  content,
  onOpen,
  onReorder,
}: {
  steps: readonly ScheduleItem[];
  nextItemId?: string;
  nameOf: (item: ScheduleItem) => string;
  content: (item: ScheduleItem) => ReactNode;
  onOpen: (item: ScheduleItem) => void;
  onReorder: (activeId: string, overId: string) => void;
}) {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 8 } }));
  function handleDragEnd({ active, over }: DragEndEvent) {
    if (over && active.id !== over.id) onReorder(String(active.id), String(over.id));
  }
  if (steps.length === 0) return null;
  return (
    <DndContext sensors={sensors} onDragEnd={handleDragEnd}>
      <SortableContext items={steps.map((item) => item.id)} strategy={verticalListSortingStrategy}>
        <ol aria-label="Order">
          {steps.map((item, index) => (
            <StepRow
              key={item.id}
              item={item}
              number={index + 1}
              name={nameOf(item)}
              isNext={item.id === nextItemId}
              onOpen={() => onOpen(item)}
            >
              {content(item)}
            </StepRow>
          ))}
        </ol>
      </SortableContext>
    </DndContext>
  );
}

function StepRow({
  item,
  number,
  name,
  isNext,
  onOpen,
  children,
}: {
  item: ScheduleItem;
  number: number;
  name: string;
  isNext: boolean;
  onOpen: () => void;
  children: ReactNode;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: item.id,
  });
  return (
    <li
      ref={setNodeRef}
      data-today={isNext || undefined}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={`${ROW_LINE} ${isDragging ? "relative z-10 opacity-60" : ""}`}
    >
      <div
        className={`flex items-center ${
          isNext ? "-mx-2.5 rounded-row bg-zinc-900/[0.05] px-2.5 dark:bg-white/[0.07]" : ""
        }`}
      >
        <button
          type="button"
          aria-haspopup="dialog"
          aria-label={`${number}: ${name}${isNext ? ", up next" : ""}`}
          onClick={onOpen}
          className="flex min-h-13 min-w-0 flex-1 items-center gap-3 text-left text-base"
        >
          <span className="w-5 shrink-0 text-right text-sm text-zinc-500 tabular-nums dark:text-zinc-500">
            {number}
          </span>
          {children}
          {isNext && (
            <span className="shrink-0 rounded-full bg-accent px-2 py-0.5 text-xs font-bold tracking-[0.05em] text-accent-foreground">
              NEXT
            </span>
          )}
        </button>
        <button
          type="button"
          {...attributes}
          {...listeners}
          aria-label={`Reorder ${number}: ${name}`}
          className="-mr-3 flex h-11 w-11 shrink-0 touch-none items-center justify-center text-zinc-400 dark:text-zinc-600"
        >
          <GripVertical className="h-5 w-5" strokeWidth={1.75} aria-hidden="true" />
        </button>
      </div>
    </li>
  );
}
