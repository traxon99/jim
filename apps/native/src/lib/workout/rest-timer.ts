import { isRestComplete, restEndsAt } from "@jim/core";

export interface Rest {
  sessionId: string;
  endsAt: Date;
}

export interface RestTimerPorts {
  /** The rest saved before the app was last closed, if any. */
  load(): Promise<{ sessionId: string; endsAt: string } | null>;
  save(rest: Rest | null): Promise<void>;
  /** Sets the "Rest complete" alert for `endsAt`, replacing any earlier one. */
  schedule(endsAt: Date): Promise<void>;
  cancel(): Promise<void>;
}

export interface RestTimer {
  get(): Rest | null;
  subscribe(listener: () => void): () => void;
  /** `from` is when the set was done, if not now; a rest already over just clears the timer. */
  start(sessionId: string, seconds: number, from?: Date): void;
  /** Ends the rest and its alert: Skip, Finish, Cancel, or the workout's last set. */
  skip(): void;
  /** −15s / +15s (issue #324). Taking off more than is left ends the rest. */
  adjust(deltaSeconds: number): void;
}

/**
 * The rest between sets, as the moment it ends rather than a countdown, so
 * it's right after any time in the background (docs/ARCHITECTURE.md §2). The
 * alert is scheduled with iOS up front: it arrives with Jim suspended or
 * closed, and with no signal, which the web needs a server push for (ADR-014).
 */
export function createRestTimer(ports: RestTimerPorts): RestTimer {
  let rest: Rest | null = null;
  let touched = false;
  const listeners = new Set<() => void>();
  const emit = () => {
    for (const listener of listeners) listener();
  };
  const report = (error: unknown) => console.error("[rest] failed:", error);

  // One at a time and in order, so a quick Skip can't be overtaken by the
  // alert it's meant to cancel.
  let queue = ports
    .load()
    .then((saved) => {
      if (!saved || touched) return;
      const endsAt = new Date(saved.endsAt);
      if (isRestComplete(endsAt, new Date())) return;
      rest = { sessionId: saved.sessionId, endsAt };
      emit();
    })
    .catch(report);

  function set(next: Rest | null) {
    touched = true;
    rest = next;
    emit();
    queue = queue
      .then(async () => {
        if (rest !== next) return;
        await (next ? ports.schedule(next.endsAt) : ports.cancel());
        await ports.save(next);
      })
      .catch(report);
  }

  return {
    get: () => rest,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    start(sessionId, seconds, from = new Date()) {
      const endsAt = restEndsAt(from, seconds);
      set(isRestComplete(endsAt, new Date()) ? null : { sessionId, endsAt });
    },
    skip: () => set(null),
    adjust(deltaSeconds) {
      if (!rest) return;
      const endsAt = restEndsAt(rest.endsAt, deltaSeconds);
      set(isRestComplete(endsAt, new Date()) ? null : { ...rest, endsAt });
    },
  };
}
