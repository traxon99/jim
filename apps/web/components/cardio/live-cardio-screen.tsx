"use client";

import { CARDIO_SPORT_COLOR, CardioSportTile } from "@/components/cardio/cardio-sport";
import { lockPageScroll } from "@/components/floating-card";
import { Check, Pause, Play, Square, Trash2 } from "@/components/icons/solar";
import { playRestAlert } from "@/lib/audio/rest-alert";
import { logFinishedRounds } from "@/lib/cardio/finish-cardio";
import { updateLiveCardio, useLiveCardio, useLiveElapsed } from "@/lib/cardio/live-store";
import { useKeepScrollOnKeyboard } from "@/lib/pwa/use-keep-scroll-on-keyboard";
import { useHideTabBarForKeyboard } from "@/lib/pwa/use-keyboard-open";
import {
  type LiveCardio,
  METERS_PER_UNIT,
  cardioDistanceUnitLabel,
  cardioInputToDistance,
  cardioMetricLabel,
  cardioMetricValue,
  cardioProfile,
  formatCardioMetric,
  formatDuration,
  livePace,
  liveSplitPace,
  metersToDistance,
  normalizeDecimalInput,
  pauseLive,
  resumeLive,
  roundPositionAt,
} from "@jim/core";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

const TIME = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });

const RING_RADIUS = 46;
const RING_LENGTH = 2 * Math.PI * RING_RADIUS;

/** A clock can't know in which second it was tapped; 2:14 lasts the whole second. */
function clock(ms: number): string {
  return formatDuration(Math.floor(ms / 1000));
}

function Tile({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="surface flex min-w-0 flex-col px-4 py-3 [--surface-radius:var(--radius-tile)]">
      <dt className="text-[13px] font-medium text-zinc-500 dark:text-zinc-400">{label}</dt>
      <dd className="flex min-w-0 items-baseline text-[34px] leading-tight font-bold tracking-[-0.03em] tabular-nums">
        {children}
      </dd>
    </div>
  );
}

function Unit({ children }: { children: React.ReactNode }) {
  return (
    <span className="ml-0.5 text-base font-semibold tracking-normal text-zinc-500">{children}</span>
  );
}

function GpsLabel({ live }: { live: LiveCardio }) {
  if (live.gps === "off") return null;
  const found = live.gps === "on" && (live.anchor != null || live.runningSince == null);
  return (
    <>
      <span
        className={`flex items-center gap-1.5 font-semibold ${found ? "text-done" : "text-zinc-500"}`}
      >
        <span
          aria-hidden="true"
          className={`h-[7px] w-[7px] rounded-full ${found ? "bg-done" : "bg-zinc-400"}`}
        />
        {found ? "GPS" : live.gps === "denied" ? "Location is off" : "Finding GPS"}
      </span>
      <span aria-hidden="true">·</span>
    </>
  );
}

/** The clock, distance and pace of a run, and each mile or kilometer so far. */
function Distance({
  live,
  elapsedMs,
  tracksDistance,
}: {
  live: LiveCardio;
  elapsedMs: number;
  tracksDistance: boolean;
}) {
  const { unit } = live;
  const profile = cardioProfile(live.kind);
  const gps = live.gps === "on";
  const typed = Number(live.typedDistance);
  const pace = gps ? livePace(live, elapsedMs) : null;
  const metric = gps
    ? pace == null
      ? null
      : formatCardioMetric(pace, unit, profile)
    : typed > 0
      ? cardioMetricValue(
          Math.floor(elapsedMs / 1000),
          cardioInputToDistance(typed, unit, profile),
          unit,
          profile,
        )
      : null;
  const splitPace = liveSplitPace(live, elapsedMs);
  const splitName = unit === "mi" ? "Mile" : "Km";
  const splits = live.splits.map((seconds, index) => ({
    label: `${splitName} ${index + 1}`,
    value: formatCardioMetric(seconds / METERS_PER_UNIT[unit], unit, profile),
    now: false,
  }));
  splits.push({
    label: `${splitName} ${live.splits.length + 1}`,
    value: splitPace == null ? "–" : formatCardioMetric(splitPace, unit, profile),
    now: true,
  });

  return (
    <div className="flex flex-col gap-2.5">
      <p
        role="timer"
        aria-label={`Time ${clock(elapsedMs)}`}
        className={`py-3 text-center leading-none font-bold tracking-[-0.045em] tabular-nums ${
          elapsedMs >= 3_600_000 ? "text-[72px]" : "text-[92px]"
        }`}
      >
        {clock(elapsedMs)}
      </p>
      {tracksDistance && (
        <dl className="grid grid-cols-2 gap-2.5">
          <Tile label="Distance">
            {gps ? (
              <>
                {metersToDistance(live.meters, unit).toFixed(2)}
                <Unit>{unit}</Unit>
              </>
            ) : (
              <>
                <input
                  type="text"
                  inputMode={profile.meters ? "numeric" : "decimal"}
                  aria-label={`Distance (${cardioDistanceUnitLabel(profile, unit)})`}
                  placeholder="0"
                  value={live.typedDistance}
                  onChange={(event) => {
                    const text = profile.meters
                      ? event.target.value.replace(/\D/g, "")
                      : normalizeDecimalInput(event.target.value);
                    updateLiveCardio((state) => ({ ...state, typedDistance: text }));
                  }}
                  className="w-full min-w-0 border-b-2 border-zinc-900/15 bg-transparent text-[34px]! leading-tight outline-none placeholder:text-zinc-400 focus:border-(--sport) dark:border-white/20"
                />
                <Unit>{cardioDistanceUnitLabel(profile, unit)}</Unit>
              </>
            )}
          </Tile>
          <Tile label={profile.metric === "speed" ? "Speed" : "Pace"}>
            {metric ?? "–"}
            <Unit>{cardioMetricLabel(profile, unit)}</Unit>
          </Tile>
        </dl>
      )}
      {tracksDistance && gps && (
        <ol aria-label="Splits" className="grid grid-cols-3 gap-2">
          {splits.slice(-6).map((split) => (
            <li
              key={split.label}
              aria-current={split.now ? "true" : undefined}
              className={`surface flex flex-col px-3 py-2 tabular-nums [--surface-radius:var(--radius-seg)] ${
                split.now ? "ring-2 ring-(--sport) ring-inset" : ""
              }`}
            >
              <span className="text-xs font-semibold text-zinc-500">{split.label}</span>
              <span className="text-[17px] leading-tight font-bold">{split.value}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

/** A bag session: the round or rest counting down in a ring, and the rounds so far. */
function Rounds({ live, elapsedMs }: { live: LiveCardio; elapsedMs: number }) {
  const plan = live.rounds;
  if (!plan) return null;
  const position = roundPositionAt(plan, elapsedMs);
  const resting = position.phase === "rest";
  const length = resting ? plan.restSeconds : plan.roundSeconds;
  return (
    <div className="flex flex-col items-center gap-5">
      <div className="relative mt-2 flex size-[min(280px,38vh)] items-center justify-center">
        <svg viewBox="0 0 100 100" className="absolute inset-0 -rotate-90" aria-hidden="true">
          <circle
            cx="50"
            cy="50"
            r={RING_RADIUS}
            fill="none"
            strokeWidth="5.5"
            className="stroke-zinc-900/[0.08] dark:stroke-white/[0.12]"
          />
          <circle
            cx="50"
            cy="50"
            r={RING_RADIUS}
            fill="none"
            strokeWidth="5.5"
            strokeLinecap="round"
            strokeDasharray={RING_LENGTH}
            strokeDashoffset={RING_LENGTH * (1 - position.remaining / length)}
            className={`transition-[stroke-dashoffset] duration-300 ease-linear motion-reduce:transition-none ${
              resting ? "stroke-zinc-400" : "stroke-(--sport)"
            }`}
          />
        </svg>
        <div className="flex flex-col items-center">
          <span
            aria-live="polite"
            className={`text-sm font-bold tracking-wide uppercase ${resting ? "text-zinc-500" : "text-(--sport)"}`}
          >
            {resting ? "Rest" : `Round ${position.round}`}
          </span>
          <span
            role="timer"
            className="text-[72px] leading-tight font-bold tracking-[-0.045em] tabular-nums"
          >
            {formatDuration(position.remaining)}
          </span>
          <span className="text-[15px] font-semibold text-zinc-500 tabular-nums">
            of {formatDuration(length)}
          </span>
        </div>
      </div>
      <ol aria-label="Rounds" className="flex flex-wrap justify-center gap-2">
        {Array.from({ length: plan.count }, (_, index) => {
          const round = index + 1;
          const done = round <= position.completed;
          const now = !resting && round === position.round;
          return (
            <li
              key={round}
              aria-current={now ? "step" : undefined}
              aria-label={`Round ${round}${done ? ", done" : ""}`}
              className={`flex h-8 w-12 items-center justify-center rounded-full text-[13px] font-bold ${
                done
                  ? "bg-done/15 text-done"
                  : now
                    ? "ring-2 ring-(--sport) ring-inset"
                    : "bg-zinc-900/[0.07] text-zinc-500 dark:bg-white/[0.12]"
              }`}
            >
              {done ? <Check className="h-4 w-4" strokeWidth={2.5} aria-hidden="true" /> : round}
            </li>
          );
        })}
      </ol>
      {(resting || position.round < plan.count) && (
        <div className="surface flex w-full items-center gap-3 px-4 py-3 [--surface-radius:var(--radius-tile)]">
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="text-base font-semibold">
              {resting || plan.restSeconds === 0
                ? `Round ${resting ? position.round : position.round + 1}`
                : "Rest"}
            </span>
            {!resting && plan.restSeconds > 0 && (
              <span className="text-[13.5px] text-zinc-500">then round {position.round + 1}</span>
            )}
          </span>
          <span className="text-xl font-bold tabular-nums">
            {formatDuration(
              resting || plan.restSeconds === 0 ? plan.roundSeconds : plan.restSeconds,
            )}
          </span>
        </div>
      )}
    </div>
  );
}

const SMALL_BUTTON =
  "press flex h-16 w-16 flex-col items-center justify-center gap-0.5 rounded-full text-xs font-semibold disabled:opacity-50";

/**
 * Cardio started from Lift, full screen while it runs (issue #1040). The
 * clock is worked out from when it started, so a locked phone or a reload
 * comes back to the right time; ending it logs the set and finishes the
 * workout.
 */
export function LiveCardioScreen({
  userId,
  title,
  exerciseName,
  tracksDistance,
  onEnd,
  onDiscard,
}: {
  userId: string;
  /** The workout's name, "Run". */
  title: string;
  exerciseName: string;
  tracksDistance: boolean;
  /** Logs it and finishes the workout; throws when that fails. */
  onEnd: () => Promise<void>;
  onDiscard: () => void;
}) {
  const live = useLiveCardio();
  const elapsedMs = useLiveElapsed(live);
  const [ending, setEnding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => lockPageScroll(), []);

  // Typing a distance never moves the screen, and the buttons step aside for the keyboard (#858, #729).
  const scrollerRef = useRef<HTMLDivElement>(null);
  useKeepScrollOnKeyboard(scrollerRef);
  const typing = useHideTabBarForKeyboard();

  const position = live?.rounds ? roundPositionAt(live.rounds, elapsedMs) : null;
  const stage = position ? `${position.phase}:${position.round}` : null;
  const completed = position?.completed ?? 0;
  const done = position?.phase === "done";

  // A bell as each round and rest begins, but not for the one it opened on.
  const lastStage = useRef<string | null>(null);
  useEffect(() => {
    if (stage && lastStage.current && lastStage.current !== stage) playRestAlert();
    lastStage.current = stage;
  }, [stage]);

  async function end() {
    if (ending) return;
    setEnding(true);
    setError(null);
    try {
      await onEnd();
    } catch {
      setError("Couldn't save it. Try again.");
      setEnding(false);
    }
  }
  const endRef = useRef(end);
  endRef.current = end;

  // Each round is a set of its own, saved as it ends; the last one ends the session.
  const liveRef = useRef(live);
  liveRef.current = live;
  useEffect(() => {
    if (done) {
      void endRef.current();
      return;
    }
    if (completed > 0 && liveRef.current) {
      logFinishedRounds(userId, liveRef.current, Date.now()).catch(() =>
        setError("Couldn't save the round. It's saved when you end."),
      );
    }
  }, [completed, done, userId]);

  if (!live) return null;
  const paused = live.runningSince == null;
  // Held for the first second, so a double tap on Start can't end it (#318).
  const justStarted = elapsedMs < 1000;

  return createPortal(
    <section
      aria-label={title}
      className={`safe-x fixed inset-0 z-20 flex flex-col overscroll-none bg-background ${CARDIO_SPORT_COLOR[live.kind]}`}
      style={{
        paddingTop: "var(--top-inset)",
        paddingBottom: "max(28px, env(safe-area-inset-bottom))",
      }}
    >
      <header className="flex touch-none items-center gap-3 px-5 pt-3 pb-2">
        <CardioSportTile kind={live.kind} size="md" />
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-[19px] leading-tight font-bold tracking-[-0.018em]">
            {live.rounds ? exerciseName : title}
          </h1>
          <p className="flex items-center gap-1.5 truncate text-sm text-zinc-500 tabular-nums dark:text-zinc-400">
            {live.rounds ? (
              <>
                {live.rounds.count} × {formatDuration(live.rounds.roundSeconds)}
                {live.rounds.restSeconds > 0 &&
                  ` · rest ${formatDuration(live.rounds.restSeconds)}`}
              </>
            ) : (
              <>
                <GpsLabel live={live} />
                Started {TIME.format(live.startedAt)}
              </>
            )}
          </p>
        </div>
      </header>

      <div
        ref={scrollerRef}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pt-1"
      >
        {live.rounds ? (
          <Rounds live={live} elapsedMs={elapsedMs} />
        ) : (
          <Distance live={live} elapsedMs={elapsedMs} tracksDistance={tracksDistance} />
        )}
      </div>

      {error && (
        <p role="alert" className="px-5 pt-2 text-center text-sm text-red-600 dark:text-red-400">
          {error}
        </p>
      )}
      <footer
        className={`grid touch-none grid-cols-3 items-center justify-items-center px-8 pt-4 ${typing ? "invisible" : ""}`}
      >
        <span>
          {paused && !ending && (
            <button
              type="button"
              onClick={onDiscard}
              className={`${SMALL_BUTTON} bg-zinc-900/[0.07] text-zinc-500 dark:bg-white/[0.12]`}
            >
              <Trash2 className="h-5 w-5" aria-hidden="true" />
              Discard
            </button>
          )}
        </span>
        <button
          type="button"
          disabled={ending || live.stopped}
          onClick={() =>
            updateLiveCardio((state) =>
              state.runningSince == null
                ? resumeLive(state, Date.now())
                : pauseLive(state, Date.now()),
            )
          }
          aria-label={paused ? "Resume" : "Pause"}
          className="press flex h-[88px] w-[88px] items-center justify-center rounded-full bg-(--sport) text-white disabled:opacity-50"
        >
          {paused ? (
            <Play className="ml-1 h-8 w-8" fill="currentColor" aria-hidden="true" />
          ) : (
            <Pause className="h-8 w-8" fill="currentColor" aria-hidden="true" />
          )}
        </button>
        <button
          type="button"
          onClick={() => void end()}
          disabled={ending || justStarted}
          className={`${SMALL_BUTTON} bg-red-500/15 text-red-600 dark:text-red-400`}
        >
          <Square className="h-4 w-4" fill="currentColor" aria-hidden="true" />
          End
        </button>
      </footer>
    </section>,
    document.body,
  );
}
