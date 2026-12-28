"use client";

import { Avatar } from "@/components/friends/avatar";
import { Check, Plus } from "@/components/icons/solar";
import { getActiveCoop, setActiveCoop } from "@/lib/coop/active";
import { coopUrl, createCoop, openCoop } from "@/lib/coop/client";
import type { CoopView } from "@/lib/coop/types";
import { buildRoutineSnapshot } from "@/lib/sharing/local";
import { shareUrl } from "@/lib/sharing/share-url";
import { useEffect, useState } from "react";
import { CoopQr } from "./coop-qr";
import { CoopLinkRow } from "./coop-workout";

/** How often the start sheet checks who's joined. */
const LOBBY_POLL_MS = 4000;

/**
 * The start sheet's co-op lobby (issue #976): opens a group for this routine
 * (or reopens the one already waiting), then shows who's joined and the link.
 * The next workout to start claims the group.
 */
export function CoopInvite({ routineId, routineName }: { routineId: string; routineName: string }) {
  const [code, setCode] = useState<string | null>(() => {
    const pending = getActiveCoop();
    return pending && pending.sessionId === null && pending.routineId === routineId
      ? pending.code
      : null;
  });
  const [view, setView] = useState<CoopView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [qrOpen, setQrOpen] = useState(false);

  useEffect(() => {
    if (code) return;
    let live = true;
    void (async () => {
      const snapshot = await buildRoutineSnapshot(routineId);
      if (!snapshot) {
        if (live) setError("Couldn't make the link");
        return;
      }
      const result = await createCoop(snapshot);
      if (!live) return;
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setActiveCoop({ code: result.value.code, sessionId: null, routineId });
      setCode(result.value.code);
    })();
    return () => {
      live = false;
    };
  }, [code, routineId]);

  useEffect(() => {
    if (!code) return;
    let live = true;
    const load = async () => {
      if (document.visibilityState !== "visible") return;
      const result = await openCoop(code);
      if (live && result.ok) setView(result.value);
    };
    void load();
    const timer = window.setInterval(() => void load(), LOBBY_POLL_MS);
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, [code]);

  if (error) {
    return (
      <p role="alert" className="px-[18px] pt-4 text-[15px] text-red-600 dark:text-red-400">
        {error}
      </p>
    );
  }

  const url = code ? coopUrl(code) : null;
  const members = (view?.members ?? []).filter((member) => !member.left);
  return (
    <section aria-label="Lift together" className="shrink-0 px-[18px] pt-4">
      <ul className="flex flex-wrap gap-4">
        {members.map((member) => (
          <li key={member.userId} className="flex w-[60px] flex-col items-center gap-1.5">
            <span className="relative">
              <Avatar
                username={member.username}
                avatar={member.avatar}
                className="h-14 w-14 text-2xl"
              />
              {!member.isMe && (
                <span className="absolute -right-0.5 -bottom-0.5 flex h-[18px] w-[18px] items-center justify-center rounded-full bg-done text-done-foreground ring-[3px] ring-white dark:ring-zinc-900">
                  <Check className="h-2.5 w-2.5" strokeWidth={3} aria-hidden="true" />
                </span>
              )}
            </span>
            <span className="w-full truncate text-center text-[13px] font-medium">
              {member.isMe ? "You" : member.username}
            </span>
          </li>
        ))}
        <li className="flex w-[60px] flex-col items-center">
          <button
            type="button"
            aria-label="Invite a friend"
            disabled={!url}
            onClick={() => url && void shareUrl(routineName, url)}
            className="press flex h-14 w-14 items-center justify-center rounded-full border-[1.5px] border-dashed border-zinc-300 text-zinc-500 disabled:opacity-50 dark:border-zinc-600"
          >
            <Plus className="h-6 w-6" aria-hidden="true" />
          </button>
        </li>
      </ul>
      {url && <CoopLinkRow url={url} title={routineName} onQr={() => setQrOpen((open) => !open)} />}
      {url && qrOpen && <CoopQr url={url} />}
    </section>
  );
}
