"use client";

import { FloatingCard } from "@/components/floating-card";
import { Avatar } from "@/components/friends/avatar";
import { Copy, QrCode, Share, X } from "@/components/icons/solar";
import { SECTION_LABEL } from "@/components/page-header";
import { lastTimeLine } from "@/components/workout/session-set-ui";
import { coopUrl } from "@/lib/coop/client";
import type { CoopMember, CoopView } from "@/lib/coop/types";
import type { CoopEvent } from "@/lib/coop/use-coop-live";
import { shareUrl } from "@/lib/sharing/share-url";
import {
  COOP_CHEERS,
  type CoopCheer,
  type CoopSet,
  type CoopState,
  type CoopStatus,
  convertCoopWeight,
  coopCurrentLiftName,
  coopProgress,
  coopStatus,
} from "@jim/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CoopRingAvatar } from "./coop-avatar";
import { CoopQr } from "./coop-qr";

// The workout screen's side of co-op (issue #976): friends ride your progress
// bar, each lift says what they did on it, and one tap opens the crew sheet.
// Your own sets stay the screen; nothing here moves them.

const STATUS_LABEL: Record<CoopStatus, string> = {
  lifting: "Lifting",
  resting: "Resting",
  done: "Done",
  away: "Away",
  waiting: "Joining",
};

/** The other members still in, in the order they joined. */
/** A value that shows for `ms` then clears, with its timer cleared on unmount. */
function useFlash<T>(ms: number): [T | null, (value: T) => void] {
  const [value, setValue] = useState<T | null>(null);
  const timer = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    },
    [],
  );
  const flash = useCallback(
    (next: T) => {
      if (timer.current !== null) window.clearTimeout(timer.current);
      setValue(next);
      timer.current = window.setTimeout(() => {
        timer.current = null;
        setValue(null);
      }, ms);
    },
    [ms],
  );
  return [value, flash];
}

export function coopFriends(view: CoopView | null): CoopMember[] {
  return (view?.members ?? []).filter((member) => !member.isMe && !member.left);
}

function convertSets(sets: readonly CoopSet[], from: CoopState["units"], to: CoopState["units"]) {
  return sets.map((set) => ({ weight: convertCoopWeight(set.weight, from, to), reps: set.reps }));
}

/** A friend's sets on one lift, in your units, as a "Last" line reads. */
export function coopLiftLine(
  member: CoopMember,
  liftKey: string,
  units: CoopState["units"],
): string | null {
  const state = member.state;
  const lift = state?.lifts.find((entry) => entry.key === liftKey);
  if (!state || !lift || lift.sets.length === 0) return null;
  return lastTimeLine(convertSets(lift.sets, state.units, units));
}

/**
 * Small avatars riding the workout's progress bar, one per friend, at how far
 * through their own plan they are. Decorative: the lift lines and the crew
 * sheet say the same in words.
 */
export function CoopBarMarks({ friends }: { friends: readonly CoopMember[] }) {
  return (
    <>
      {friends.map((member) => (
        <span
          key={member.userId}
          data-coop-mark
          className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 transition-[left] duration-500 ease-out motion-reduce:transition-none"
          style={{ left: `${Math.max(2, Math.min(98, coopProgress(member.state) * 100))}%` }}
        >
          <Avatar
            username={member.username}
            avatar={member.avatar}
            className="h-4 w-4 text-[9px] ring-2 ring-background"
          />
        </span>
      ))}
    </>
  );
}

/**
 * Your progress with friends on it, for when the pace tracker is off (Simple
 * mode): the same slim bar, and a tap opens the crew sheet.
 */
export function CoopProgressBar({
  done,
  planned,
  friends,
  onOpen,
}: {
  done: number;
  planned: number | null;
  friends: readonly CoopMember[];
  onOpen: () => void;
}) {
  const total = Math.max(planned ?? 0, done, 1);
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`Lifting together: ${friends.map((member) => member.username).join(", ")}`}
      className="flex min-h-11 items-center"
    >
      <span className="relative flex h-1.5 w-full gap-0.5 text-accent" aria-hidden="true">
        {total <= 24 ? (
          Array.from({ length: total }, (_, i) => (
            <span
              // biome-ignore lint/suspicious/noArrayIndexKey: one fixed segment per planned set
              key={i}
              className={`flex-1 rounded-full ${i < done ? "bg-current" : "bg-zinc-200 dark:bg-zinc-800"}`}
            />
          ))
        ) : (
          <span className="flex-1 overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800">
            <span
              className="block h-full rounded-full bg-current"
              style={{ width: `${(done / total) * 100}%` }}
            />
          </span>
        )}
        <CoopBarMarks friends={friends} />
      </span>
    </button>
  );
}

/** Each friend's sets on this lift, under its "Last" line; tapping opens the crew sheet. */
export function CoopLiftLines({
  friends,
  liftKey,
  units,
  onOpen,
  className = "",
}: {
  friends: readonly CoopMember[];
  liftKey: string;
  units: CoopState["units"];
  onOpen: () => void;
  className?: string;
}) {
  const lines = friends.flatMap((member) => {
    const line = coopLiftLine(member, liftKey, units);
    return line ? [{ member, line }] : [];
  });
  if (lines.length === 0) return null;
  return (
    <button
      type="button"
      onClick={onOpen}
      className={`flex flex-col items-start gap-1 text-left tabular-nums ${className}`}
    >
      {lines.map(({ member, line }) => (
        <span key={member.userId} className="flex min-w-0 items-center gap-2">
          <Avatar
            username={member.username}
            avatar={member.avatar}
            className="h-[18px] w-[18px] text-[10px]"
          />
          <span className="sr-only">{member.username}</span>
          <span className="truncate text-zinc-950 dark:text-zinc-50">{line}</span>
        </span>
      ))}
    </button>
  );
}

function memberLine(member: CoopMember, now: Date): { text: string; live: boolean } {
  const status = coopStatus(member.state, member.stateAt, now);
  const lift = status === "done" || status === "waiting" ? null : coopCurrentLiftName(member.state);
  return {
    text: lift ? `${STATUS_LABEL[status]} · ${lift}` : STATUS_LABEL[status],
    live: status === "lifting",
  };
}

function useNow(ms: number) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), ms);
    return () => window.clearInterval(timer);
  }, [ms]);
  return now;
}

/** One person's sets on a lift, as chips: done, the one they're on, still to do. */
function LiftChips({
  state,
  liftKey,
  units,
  current,
}: {
  state: CoopState | null;
  liftKey: string;
  units: CoopState["units"];
  current: boolean;
}) {
  const lift = state?.lifts.find((entry) => entry.key === liftKey);
  if (!state || !lift) return <span className="text-sm text-zinc-500">—</span>;
  const done = convertSets(lift.sets, state.units, units);
  const planned = Math.max(lift.planned ?? 0, done.length);
  const last = done.at(-1);
  return (
    <span className="flex min-w-0 flex-wrap gap-1.5">
      {Array.from({ length: planned }, (_, i) => {
        const set = done[i];
        if (set) {
          return (
            <span
              // biome-ignore lint/suspicious/noArrayIndexKey: one chip per set slot
              key={i}
              className="rounded-control bg-done/15 px-2 py-1 text-sm font-semibold tabular-nums"
            >
              {set.weight ?? "—"}×{set.reps ?? "—"}
            </span>
          );
        }
        const now = current && i === done.length;
        return (
          <span
            // biome-ignore lint/suspicious/noArrayIndexKey: one chip per set slot
            key={i}
            className={`rounded-control px-2 py-1 text-sm tabular-nums ring-1 ring-inset ${
              now
                ? "font-semibold text-done ring-2 ring-done"
                : "text-zinc-400 ring-zinc-900/10 dark:text-zinc-500 dark:ring-white/15"
            }`}
          >
            {last?.weight ?? "—"}
          </span>
        );
      })}
    </span>
  );
}

/**
 * Everyone in the workout side by side (issue #976): progress, what each is
 * on, the lift you're on compared set by set, cheers and the link.
 */
export function CoopCrewSheet({
  view,
  me,
  units,
  liftKey,
  liftName,
  onCheer,
  onLeave,
  onClose,
}: {
  view: CoopView;
  me: CoopState | null;
  units: CoopState["units"];
  /** The lift you're on, to compare. */
  liftKey: string | null;
  liftName: string | null;
  onCheer: (to: string, emoji: CoopCheer) => void;
  onLeave: () => void;
  onClose: () => void;
}) {
  const now = useNow(5000);
  const friends = coopFriends(view);
  const meMember = view.members.find((member) => member.isMe);
  const people = meMember ? [{ ...meMember, state: me ?? meMember.state }, ...friends] : friends;
  const [cheerTo, setCheerTo] = useState<string | null>(friends[0]?.userId ?? null);
  const [sent, flashSent] = useFlash<string>(900);
  const [qrOpen, setQrOpen] = useState(false);
  const url = coopUrl(view.code);
  const live = friends.some((member) => {
    const status = coopStatus(member.state, member.stateAt, now);
    return status === "lifting" || status === "resting";
  });

  return (
    <FloatingCard labelledBy="coop-crew-title" onClose={onClose} anchor="bottom">
      {(requestClose) => (
        <>
          <div className="flex items-start gap-3 px-5 pt-5">
            <div className="min-w-0 flex-1">
              <h2 id="coop-crew-title" className="truncate text-2xl font-bold tracking-[-0.025em]">
                {view.name}
              </h2>
              <p className="flex items-center gap-2 text-[15px] text-zinc-500 dark:text-zinc-400">
                {live && (
                  <span className="flex items-center gap-1.5 font-semibold text-done">
                    <span className="h-2 w-2 rounded-full bg-done" aria-hidden="true" />
                    Live
                  </span>
                )}
                <span className="tabular-nums">{people.length} lifting</span>
              </p>
            </div>
            <button
              type="button"
              aria-label="Close"
              onClick={requestClose}
              className="press -m-[5px] flex h-11 w-11 shrink-0 items-center justify-center rounded-full"
            >
              <span className="flex h-[34px] w-[34px] items-center justify-center rounded-full bg-zinc-900/[0.07] text-zinc-500 dark:bg-white/[0.12] dark:text-zinc-400">
                <X className="h-[17px] w-[17px]" aria-hidden="true" />
              </span>
            </button>
          </div>

          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain px-5 pb-5">
            <ul className="mt-2 divide-y divide-zinc-900/[0.08] dark:divide-white/[0.1]">
              {people.map((person) => {
                const line = person.isMe
                  ? {
                      text: coopCurrentLiftName(person.state) ?? STATUS_LABEL.lifting,
                      live: false,
                    }
                  : memberLine(person, now);
                const planned = person.state?.setsPlanned ?? null;
                const done = person.state?.setsDone ?? 0;
                return (
                  <li key={person.userId} className="flex items-center gap-3 py-3">
                    <CoopRingAvatar
                      username={person.username}
                      avatar={person.avatar}
                      progress={coopProgress(person.state)}
                      live={line.live}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[17px] font-semibold">
                        {person.isMe ? "You" : person.username}
                      </span>
                      <span
                        className={`block truncate text-[15px] ${
                          line.live ? "font-semibold text-done" : "text-zinc-500 dark:text-zinc-400"
                        }`}
                      >
                        {line.text}
                      </span>
                    </span>
                    <span className="text-[15px] font-semibold text-zinc-500 tabular-nums dark:text-zinc-400">
                      {planned ? `${done}/${planned}` : done}
                    </span>
                  </li>
                );
              })}
            </ul>

            {liftKey && liftName && (
              <>
                <h3 className={`${SECTION_LABEL} mt-4 mb-2 px-1`}>{liftName}</h3>
                <ul className="flex flex-col divide-y divide-zinc-900/[0.08] rounded-tile bg-zinc-100 px-3.5 dark:divide-white/[0.1] dark:bg-zinc-800">
                  {people.map((person) => (
                    <li key={person.userId} className="flex items-center gap-3 py-2.5">
                      <Avatar
                        username={person.username}
                        avatar={person.avatar}
                        className="h-[30px] w-[30px] text-sm"
                      />
                      <span className="sr-only">{person.isMe ? "You" : person.username}</span>
                      <LiftChips
                        state={person.state}
                        liftKey={liftKey}
                        units={units}
                        current={person.state?.current === liftKey}
                      />
                    </li>
                  ))}
                </ul>
              </>
            )}

            {friends.length > 0 && (
              <div className="mt-4 flex flex-col gap-2">
                {friends.length > 1 && (
                  <div className="flex gap-2 overflow-x-auto">
                    {friends.map((member) => (
                      <button
                        key={member.userId}
                        type="button"
                        aria-pressed={cheerTo === member.userId}
                        onClick={() => setCheerTo(member.userId)}
                        className={`press flex h-9 shrink-0 items-center gap-1.5 rounded-full pr-3 pl-1 text-[15px] font-medium ${
                          cheerTo === member.userId
                            ? "bg-accent text-accent-foreground"
                            : "bg-zinc-900/[0.06] dark:bg-white/[0.1]"
                        }`}
                      >
                        <Avatar
                          username={member.username}
                          avatar={member.avatar}
                          className="h-7 w-7 text-xs"
                        />
                        {member.username}
                      </button>
                    ))}
                  </div>
                )}
                <div className="grid grid-cols-4 gap-2">
                  {COOP_CHEERS.map((emoji) => (
                    <button
                      key={emoji}
                      type="button"
                      aria-label={`Send ${emoji}`}
                      disabled={!cheerTo}
                      onClick={() => {
                        if (!cheerTo) return;
                        onCheer(cheerTo, emoji);
                        flashSent(emoji);
                      }}
                      className={`press flex h-[52px] items-center justify-center rounded-full bg-zinc-900/[0.06] text-2xl dark:bg-white/[0.1] ${
                        sent === emoji ? "coop-cheer-sent" : ""
                      }`}
                    >
                      {emoji}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <CoopLinkRow url={url} title={view.name} onQr={() => setQrOpen((open) => !open)} />
            {qrOpen && <CoopQr url={url} />}

            <button
              type="button"
              onClick={() => {
                onLeave();
                requestClose();
              }}
              className="mt-2 flex min-h-11 items-center justify-center text-[16px] font-semibold text-red-600 dark:text-red-400"
            >
              Leave
            </button>
          </div>
        </>
      )}
    </FloatingCard>
  );
}

/** The link as a chip to copy, beside QR and Share. */
export function CoopLinkRow({
  url,
  title,
  onQr,
}: {
  url: string;
  title: string;
  onQr: () => void;
}) {
  const [copiedFlag, flashCopied] = useFlash<true>(1500);
  const copied = copiedFlag !== null;
  // The code, not the link: an installed iPhone app can't open links, so
  // that friend types it in (Join a friend on the Lift tab).
  const shown = url.slice(url.lastIndexOf("/") + 1);
  return (
    <div className="mt-4 flex gap-2">
      <div className="flex h-[52px] min-w-0 flex-1 items-center gap-2 rounded-seg bg-zinc-100 pr-2 pl-4 dark:bg-zinc-800">
        <span className="allow-pwa-select min-w-0 flex-1 truncate font-mono text-[17px] font-semibold tracking-[0.12em]">
          {shown}
        </span>
        <button
          type="button"
          aria-label={copied ? "Copied" : "Copy link"}
          onClick={() => {
            void navigator.clipboard?.writeText(url).then(() => {
              flashCopied(true);
            });
          }}
          className="press flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-control bg-white shadow-sm dark:bg-zinc-900"
        >
          <Copy className={`h-[19px] w-[19px] ${copied ? "text-done" : ""}`} aria-hidden="true" />
        </button>
      </div>
      <button
        type="button"
        aria-label="QR code"
        onClick={onQr}
        className="press flex h-[52px] w-[52px] shrink-0 items-center justify-center rounded-seg bg-zinc-100 dark:bg-zinc-800"
      >
        <QrCode className="h-[23px] w-[23px]" aria-hidden="true" />
      </button>
      <button
        type="button"
        aria-label="Share link"
        onClick={() => void shareUrl(title, url)}
        className="press flex h-[52px] w-[52px] shrink-0 items-center justify-center rounded-seg bg-zinc-100 dark:bg-zinc-800"
      >
        <Share className="h-[22px] w-[22px]" aria-hidden="true" />
      </button>
    </div>
  );
}

/** How long a capsule stays up before it slides away. */
const SHOW_MS = 4000;
/** Matches .record-toast-out in globals.css. */
const EXIT_MS = 190;

/**
 * A friend's PR, or a cheer sent to you, drops in from the top for a few
 * seconds (issue #976), like a cardio record (#872); a PR offers a fist bump back.
 */
export function CoopEventToast({
  event,
  units,
  onBump,
  onDone,
}: {
  event: CoopEvent;
  units: CoopState["units"];
  onBump: (to: string) => void;
  onDone: () => void;
}) {
  const [leaving, setLeaving] = useState(false);
  const [bumped, setBumped] = useState(false);
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new event (key) restarts it.
  useEffect(() => {
    setLeaving(false);
    setBumped(false);
    const leave = window.setTimeout(() => setLeaving(true), SHOW_MS);
    const done = window.setTimeout(() => onDoneRef.current(), SHOW_MS + EXIT_MS);
    return () => {
      window.clearTimeout(leave);
      window.clearTimeout(done);
    };
  }, [event.key]);

  const { member } = event;
  const detail =
    event.kind === "pr"
      ? `${event.lift} · ${
          lastTimeLine([
            {
              weight: convertCoopWeight(event.weight, member.state?.units ?? units, units),
              reps: event.reps,
            },
          ]) ?? ""
        }`
      : null;

  return createPortal(
    <output
      aria-live="polite"
      className="safe-x pointer-events-none fixed inset-x-0 z-40 flex justify-center px-4"
      style={{ top: "calc(var(--top-inset) + 8px)" }}
    >
      <div
        key={event.key}
        className={`surface pointer-events-auto flex w-full max-w-sm items-center gap-3 rounded-full py-2 pr-2 pl-2.5 shadow-lg ${
          leaving ? "record-toast-out" : "record-toast-in"
        }`}
      >
        <Avatar username={member.username} avatar={member.avatar} className="h-10 w-10 text-base" />
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 text-[15px] font-semibold">
            <span className="truncate">{member.username}</span>
            {event.kind === "pr" && (
              <span className="rounded-full bg-amber-100 px-1.5 text-[11px] font-bold tracking-wide text-amber-800 dark:bg-amber-900/50 dark:text-amber-300">
                PR
              </span>
            )}
            {event.kind === "cheer" && <span className="text-lg leading-none">{event.emoji}</span>}
          </p>
          {detail && <p className="truncate text-sm text-zinc-500 tabular-nums">{detail}</p>}
        </div>
        {event.kind === "pr" && (
          <button
            type="button"
            aria-label={`Fist bump ${member.username}`}
            disabled={bumped}
            onClick={() => {
              setBumped(true);
              onBump(member.userId);
            }}
            className={`press flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-zinc-900/[0.06] text-[22px] dark:bg-white/[0.1] ${
              bumped ? "coop-cheer-sent" : ""
            }`}
          >
            👊
          </button>
        )}
      </div>
    </output>,
    document.body,
  );
}
