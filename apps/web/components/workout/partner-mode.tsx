"use client";

import { FloatingCard } from "@/components/floating-card";
import { Avatar } from "@/components/friends/avatar";
import { Check, Plus, Timer, UserMinus } from "@/components/icons/solar";
import { type PartnerSetRow, type SessionRow, db } from "@/lib/db/schema";
import { useFriends } from "@/lib/friends/use-friends";
import { PARTNER_NAME_MAX, cleanPartnerName } from "@/lib/partner";
import { useLogGuard } from "@/lib/workout/log-guard";
import { formatSetValue } from "@/lib/workout/set-field-edit";
import { exerciseDisplayName, normalizeDecimalInput } from "@jim/core";
import { useLiveQuery } from "dexie-react-hooks";
import { useState } from "react";
import { formatClock } from "./rest-timer-bar";
import {
  canUnlogSet,
  lastTimeLine,
  parseSetDraftNumber,
  sessionSetTableSizes,
} from "./session-set-ui";

/**
 * Partner mode (issue #891): log a training partner's sets beside your own.
 * The workout screen gets a You / partner switch under its header; the
 * partner side shows each lift with the partner's own sets and last time.
 */

export type Lifter = "me" | "partner";

/** The You / partner switch under the workout header. */
export function LifterSwitch({
  partnerName,
  value,
  onChange,
  myCount,
  partnerCount,
  plannedCount,
  restRemaining,
  onEditPartner,
}: {
  partnerName: string;
  value: Lifter;
  onChange: (next: Lifter) => void;
  myCount: number;
  partnerCount: number;
  plannedCount: number | null;
  /** Your rest still counting, shown on your side while the partner lifts. */
  restRemaining: number | null;
  onEditPartner: () => void;
}) {
  // Your own initial on your side; the friend list knows your username.
  const { load } = useFriends();
  const myName = load.status === "ready" ? load.username : null;
  const count = (n: number) => (plannedCount ? `${n}/${plannedCount}` : String(n));
  const segment = (lifter: Lifter) => {
    const on = value === lifter;
    const mine = lifter === "me";
    const name = mine ? "You" : partnerName;
    return (
      <button
        type="button"
        role="tab"
        aria-selected={on}
        onClick={() => (on && !mine ? onEditPartner() : onChange(lifter))}
        className={`press flex min-h-12 min-w-0 items-center gap-2 rounded-xl px-2.5 text-base font-semibold transition-colors ${
          on
            ? "bg-white text-zinc-950 shadow-sm dark:bg-zinc-700 dark:text-zinc-50"
            : "text-zinc-500 dark:text-zinc-400"
        }`}
      >
        <Avatar
          username={mine ? (myName ?? "You") : partnerName}
          avatar={null}
          className="h-7 w-7 text-sm"
        />
        <span className="min-w-0 truncate">{name}</span>
        {mine && !on && restRemaining !== null ? (
          <span className="ml-auto flex shrink-0 items-center gap-1 text-sm font-semibold tabular-nums text-sky-500">
            <Timer className="h-4 w-4" aria-hidden="true" />
            {formatClock(restRemaining)}
          </span>
        ) : (
          <span className="ml-auto shrink-0 text-sm font-semibold tabular-nums text-zinc-500 dark:text-zinc-400">
            {count(mine ? myCount : partnerCount)}
          </span>
        )}
      </button>
    );
  };
  return (
    <div
      role="tablist"
      aria-label="Lifter"
      className="grid grid-cols-2 gap-1 rounded-2xl bg-zinc-200/70 p-1 dark:bg-zinc-800"
    >
      {segment("me")}
      {segment("partner")}
    </div>
  );
}

interface Draft {
  weight: string;
  reps: string;
}

function valueText(value: string | number | null | undefined): string {
  if (value == null || value === "") return "";
  return formatSetValue(Number(value));
}

/**
 * One lift on the partner's side: their logged sets (tap ✓ to undo), the
 * rows still to do with weight and reps to fill in, and Add Set.
 */
export function PartnerExerciseCard({
  turnId,
  name,
  units,
  logged,
  lastTime,
  plannedCount,
  onLog,
  onUnlog,
}: {
  /** Marks the card so the switch can bring this lift into view. */
  turnId: string;
  name: string;
  units: string;
  logged: readonly PartnerSetRow[];
  /** The partner's sets from the last workout they did this lift in. */
  lastTime: readonly PartnerSetRow[];
  /** How many rows to show before Add Set: your plan for this lift. */
  plannedCount: number;
  /** Saves the set; the switch flips back to you once it has. */
  onLog: (values: {
    setIndex: number;
    weight: number | null;
    reps: number | null;
  }) => Promise<void>;
  onUnlog: (row: PartnerSetRow) => Promise<void>;
}) {
  const sizes = sessionSetTableSizes(false);
  const [added, setAdded] = useState(0);
  const [drafts, setDrafts] = useState<Record<number, Draft>>({});
  const [error, setError] = useState<string | null>(null);
  // A double tap on Log must not save twice (#491), nor land on your own
  // list once the switch flips back.
  const guard = useLogGuard(logged);
  const pendingCount = Math.max(plannedCount - logged.length, 0) + added;
  const lastLine = lastTimeLine(
    lastTime.map((row) => ({
      weight: row.weight == null ? null : Number(row.weight),
      reps: row.reps,
    })),
  );

  // A row's starting values: this workout's previous set, else last time's
  // set in the same spot, else last time's final set.
  function defaultFor(setIndex: number): Draft {
    const previous = logged.at(-1);
    const fromLast = lastTime[setIndex] ?? lastTime.at(-1);
    const source = previous ?? fromLast;
    return {
      weight: valueText(source?.weight),
      reps: source?.reps == null ? "" : String(source.reps),
    };
  }
  function draftFor(row: number): Draft {
    return drafts[row] ?? defaultFor(logged.length + row);
  }
  function update(row: number, patch: Partial<Draft>) {
    setDrafts((current) => ({ ...current, [row]: { ...draftFor(row), ...patch } }));
  }
  async function log(row: number) {
    const draft = draftFor(row);
    setError(null);
    try {
      await guard.run(async () => {
        await onLog({
          setIndex: logged.length,
          weight: parseSetDraftNumber(draft.weight),
          reps: parseSetDraftNumber(draft.reps),
        });
        // The rows below move up one: shift their typed values with them.
        setDrafts((current) => {
          const next: Record<number, Draft> = {};
          for (const [key, value] of Object.entries(current)) {
            const index = Number(key);
            if (index > row) next[index - 1] = value;
            else if (index < row) next[index] = value;
          }
          return next;
        });
        if (row >= Math.max(plannedCount - logged.length, 0)) setAdded((n) => Math.max(n - 1, 0));
      });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Couldn't save. Try again.");
    }
  }
  // Undo puts the set back as the next row with the values it was logged
  // with (#645), so a stray tap loses nothing.
  async function unlog(set: PartnerSetRow) {
    setError(null);
    try {
      await onUnlog(set);
      setDrafts((current) => {
        const next: Record<number, Draft> = {
          0: { weight: valueText(set.weight), reps: set.reps == null ? "" : String(set.reps) },
        };
        for (const [key, value] of Object.entries(current)) next[Number(key) + 1] = value;
        return next;
      });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Couldn't undo. Try again.");
    }
  }

  return (
    <section
      aria-label={name}
      data-turn-lift={turnId}
      className="surface relative flex flex-col gap-3 rounded-3xl border border-transparent p-4"
    >
      <h2 className={`${sizes.title} min-w-0`}>{name}</h2>
      {lastLine && <p className={`${sizes.meta} -mt-2 tabular-nums`}>Last {lastLine}</p>}
      <table className="w-full border-separate border-spacing-0 text-left">
        <thead>
          <tr className={sizes.headerRow}>
            <th className={`w-9 pl-2 ${sizes.headerCell}`}>Set</th>
            <th className={`text-center ${sizes.headerCell}`}>{units}</th>
            <th className={`w-14 text-center ${sizes.headerCell}`}>Reps</th>
            <th className={sizes.headerCell} />
          </tr>
        </thead>
        <tbody>
          {logged.map((row, i) => (
            <tr
              key={row.id}
              className="[&>td]:border-y-2 [&>td]:border-transparent [&>td]:bg-done/10 [&>td]:bg-clip-padding [&>td:first-child]:rounded-l-2xl [&>td:last-child]:rounded-r-2xl"
            >
              <td className={`${sizes.indexCell} text-done!`}>{i + 1}</td>
              <td className="py-2 pr-2 text-center text-xl font-semibold tabular-nums">
                {row.weight == null ? "—" : formatSetValue(Number(row.weight))}
              </td>
              <td className="py-2 pr-2 text-center text-xl font-semibold tabular-nums">
                {row.reps ?? "—"}
              </td>
              <td className={sizes.actionCell}>
                <div className="flex min-w-22 items-center justify-end">
                  <button
                    type="button"
                    aria-label={`Set ${i + 1} logged. Undo`}
                    onClick={() => {
                      if (canUnlogSet(row.completedAt, new Date())) void unlog(row);
                    }}
                    className="press flex min-h-11 min-w-11 items-center justify-center"
                  >
                    <span className="flex h-11 w-11 items-center justify-center rounded-full bg-done text-done-foreground">
                      <Check className="h-5 w-5" strokeWidth={2.25} aria-hidden="true" />
                    </span>
                  </button>
                </div>
              </td>
            </tr>
          ))}
          {Array.from({ length: pendingCount }, (_, row) => {
            const draft = draftFor(row);
            const label = logged.length + row + 1;
            return (
              <tr key={`p${label}`} className="[&>td]:border-y-2 [&>td]:border-transparent">
                <td className={sizes.indexCell}>{label}</td>
                <td className={sizes.cell}>
                  <input
                    type="text"
                    inputMode="decimal"
                    aria-label={`Set ${label} weight`}
                    value={draft.weight}
                    placeholder="—"
                    onChange={(event) =>
                      update(row, { weight: normalizeDecimalInput(event.target.value) })
                    }
                    className={`${sizes.input} ${sizes.inputBorder}`}
                  />
                </td>
                <td className={sizes.cell}>
                  <input
                    type="number"
                    inputMode="numeric"
                    aria-label={`Set ${label} reps`}
                    value={draft.reps}
                    placeholder="—"
                    onChange={(event) => update(row, { reps: event.target.value })}
                    className={`${sizes.input} ${sizes.inputBorder}`}
                  />
                </td>
                <td className={sizes.actionCell}>
                  <div className="flex min-w-22 items-center justify-end">
                    <button
                      type="button"
                      aria-label={`Log set ${label}`}
                      onClick={() => void log(row)}
                      className={row === 0 ? sizes.logButton : sizes.laterLogButton}
                    >
                      <Check className={sizes.rowIcon} strokeWidth={2.25} aria-hidden="true" />
                    </button>
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <button
        type="button"
        onClick={() => setAdded((n) => n + 1)}
        className="flex min-h-11 items-center gap-1.5 self-start text-base font-semibold"
      >
        <Plus className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
        Add Set
      </button>
      {error && (
        <p role="alert" className="text-sm text-red-600 dark:text-red-500">
          {error}
        </p>
      )}
    </section>
  );
}

/**
 * Who you're training with: a friend, someone you've trained with before, or
 * any name. With a partner already picked it also offers to remove them.
 */
export function PartnerPickerCard({
  current,
  recentNames,
  onPick,
  onRemove,
  onClose,
}: {
  current: string | null;
  recentNames: readonly string[];
  onPick: (name: string) => void;
  onRemove: () => void;
  onClose: () => void;
}) {
  const { load } = useFriends();
  const [typed, setTyped] = useState("");
  const query = typed.trim().toLowerCase();
  const friends =
    load.status === "ready" ? load.friends.filter((friend) => friend.status === "accepted") : [];
  const friendNames = new Set(friends.map((friend) => friend.username.toLowerCase()));
  const recents = recentNames.filter((name) => !friendNames.has(name.toLowerCase()));
  const people = [
    ...recents.map((name) => ({ key: `r:${name}`, name, avatar: null as string | null })),
    ...friends.map((friend) => ({
      key: `f:${friend.userId}`,
      name: friend.username,
      avatar: friend.avatar,
    })),
  ].filter((person) => query === "" || person.name.toLowerCase().includes(query));
  const typedName = cleanPartnerName(typed);
  const typedIsListed = people.some(
    (person) => person.name.toLowerCase() === typedName?.toLowerCase(),
  );

  return (
    <FloatingCard labelledBy="partner-picker-title" anchor="bottom" onClose={onClose}>
      {(close) => (
        <>
          <h2
            id="partner-picker-title"
            className="touch-none px-5 pt-5 text-2xl font-bold tracking-tight"
          >
            Train with
          </h2>
          <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain px-5 py-3">
            <input
              type="text"
              value={typed}
              maxLength={PARTNER_NAME_MAX}
              placeholder="Name"
              aria-label="Partner's name"
              autoCapitalize="words"
              onChange={(event) => setTyped(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && typedName) {
                  onPick(typedName);
                  close();
                }
              }}
              className="min-h-11 rounded-xl bg-zinc-100 px-3 text-base text-zinc-950 dark:bg-zinc-800 dark:text-zinc-50"
            />
            {(people.length > 0 || (typedName && !typedIsListed)) && (
              <ul className="flex flex-col overflow-hidden rounded-2xl bg-zinc-100/70 dark:bg-zinc-800/60">
                {typedName && !typedIsListed && (
                  <li>
                    <PersonRow
                      name={typedName}
                      avatar={null}
                      onClick={() => {
                        onPick(typedName);
                        close();
                      }}
                    />
                  </li>
                )}
                {people.map((person) => (
                  <li key={person.key}>
                    <PersonRow
                      name={person.name}
                      avatar={person.avatar}
                      picked={current?.toLowerCase() === person.name.toLowerCase()}
                      onClick={() => {
                        onPick(person.name);
                        close();
                      }}
                    />
                  </li>
                ))}
              </ul>
            )}
          </div>
          {current && (
            <div className="touch-none px-5 pt-1 pb-5">
              <button
                type="button"
                onClick={() => {
                  onRemove();
                  close();
                }}
                className="press flex min-h-12 w-full items-center justify-center gap-2 rounded-full bg-zinc-100 text-base font-semibold text-red-600 dark:bg-zinc-800 dark:text-red-500"
              >
                <UserMinus className="h-5 w-5" aria-hidden="true" />
                Remove {current}
              </button>
            </div>
          )}
          {!current && <div className="pb-3" />}
        </>
      )}
    </FloatingCard>
  );
}

function PersonRow({
  name,
  avatar,
  picked = false,
  onClick,
}: {
  name: string;
  avatar: string | null;
  picked?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={picked}
      className="press flex min-h-14 w-full items-center gap-3 border-b border-zinc-200 px-3 text-left last:border-b-0 dark:border-zinc-700"
    >
      <Avatar username={name} avatar={avatar} className="h-9 w-9 text-base" />
      <span className="min-w-0 flex-1 truncate text-base font-semibold">{name}</span>
      {picked && (
        <span className="flex h-7 w-7 items-center justify-center rounded-full bg-accent text-accent-foreground">
          <Check className="h-4 w-4" strokeWidth={2.5} aria-hidden="true" />
        </span>
      )}
    </button>
  );
}

/** A partner's lifts in a finished workout: the summary and History's workout detail. */
export function PartnerSetsSummary({
  partnerName,
  rows,
  nameFor,
}: {
  partnerName: string;
  rows: readonly PartnerSetRow[];
  /** A lift's display name, by session exercise id. */
  nameFor: (sessionExerciseId: string) => string;
}) {
  const live = rows.filter((row) => !row.deletedAt);
  if (live.length === 0) return null;
  const order: string[] = [];
  const byExercise = new Map<string, PartnerSetRow[]>();
  for (const row of [...live].sort((a, b) => a.completedAt.getTime() - b.completedAt.getTime())) {
    if (!byExercise.has(row.sessionExerciseId)) {
      order.push(row.sessionExerciseId);
      byExercise.set(row.sessionExerciseId, []);
    }
    byExercise.get(row.sessionExerciseId)?.push(row);
  }
  return (
    <section aria-label={partnerName} className="flex flex-col gap-2">
      <h2 className="flex items-center gap-2 px-1 text-sm font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-500">
        <Avatar username={partnerName} avatar={null} className="h-5 w-5 text-[11px]" />
        {partnerName}
      </h2>
      <ul className="surface flex flex-col rounded-3xl px-4">
        {order.map((sectionId) => {
          const sets = (byExercise.get(sectionId) ?? []).sort((a, b) => a.setIndex - b.setIndex);
          const first = sets[0];
          if (!first) return null;
          return (
            <li
              key={sectionId}
              className="flex flex-col gap-0.5 border-b border-zinc-200 py-3 last:border-b-0 dark:border-zinc-800"
            >
              <span className="text-base font-semibold">{nameFor(sectionId)}</span>
              <span className="text-sm tabular-nums text-zinc-500 dark:text-zinc-500">
                {lastTimeLine(
                  sets.map((row) => ({
                    weight: row.weight == null ? null : Number(row.weight),
                    reps: row.reps,
                  })),
                )}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** The partner's lifts for a finished workout, read from this phone; nothing when there's no partner. */
export function SessionPartnerSets({ session }: { session: SessionRow }) {
  const rows = useLiveQuery(
    () => db.partnerSets.where("sessionId").equals(session.id).toArray(),
    [session.id],
  );
  const sections = useLiveQuery(
    () => db.sessionExercises.where("sessionId").equals(session.id).toArray(),
    [session.id],
  );
  const exercises = useLiveQuery(() => db.exercises.toArray(), []);
  // A removed lift takes its partner sets with it, like your own.
  const exerciseBySection = new Map(
    (sections ?? []).filter((se) => !se.deletedAt).map((se) => [se.id, se.exerciseId]),
  );
  const live = (rows ?? []).filter(
    (row) => !row.deletedAt && exerciseBySection.has(row.sessionExerciseId),
  );
  const first = live[0];
  if (!first) return null;
  const byId = new Map((exercises ?? []).map((exercise) => [exercise.id, exercise]));
  return (
    <PartnerSetsSummary
      partnerName={session.partnerName ?? first.partnerName}
      rows={live}
      nameFor={(sectionId) => {
        const exercise = byId.get(exerciseBySection.get(sectionId) ?? "");
        return exercise ? exerciseDisplayName(exercise) : "Exercise";
      }}
    />
  );
}
