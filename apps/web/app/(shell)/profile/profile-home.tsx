"use client";

import { Avatar } from "@/components/friends/avatar";
import { Lock, Pencil, Send, Settings, UserPlus } from "@/components/icons/solar";
import { BackLink, FLOATING_BUTTON } from "@/components/page-header";
import { ProfileBodyTab } from "@/components/profile/profile-body-tab";
import { ProfileLiftHighlights } from "@/components/profile/profile-lift-highlights";
import { ProfilePostCards } from "@/components/profile/profile-post-cards";
import { ProfileRecordsTab } from "@/components/profile/profile-records-tab";
import { ProfileStatCard } from "@/components/profile/profile-stat-card";
import { ProfileSegments, type ProfileTab } from "@/components/profile/profile-tabs";
import { ProfileWeekDiscs } from "@/components/profile/profile-week-discs";
import { ShareProfileSheet } from "@/components/profile/share-profile-sheet";
import { fetchOwnPosts, fetchProfile } from "@/lib/friends/client";
import type { OwnPost, ProfileLiftHighlight, ProfilePayload } from "@/lib/friends/types";
import { ownLiftHighlights } from "@/lib/profile/lift-highlights";
import { useOwnProfileHeader } from "@/lib/profile/own-stats";
import { useToday } from "@/lib/pwa/use-today";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";

/** `?tab=records` (or body) opens that tab; PRs land here from History (#893). */
function profileTabFromParam(value: string | null): ProfileTab {
  return value === "records" || value === "body" ? value : "posts";
}

const ICON = "h-6 w-6";

export function ProfileHome() {
  const today = useToday();
  const searchParams = useSearchParams();
  const header = useOwnProfileHeader(today);
  const [tab, setTab] = useState<ProfileTab>(() => profileTabFromParam(searchParams.get("tab")));
  const [profile, setProfile] = useState<ProfilePayload | null>(null);
  const [lifts, setLifts] = useState<ProfileLiftHighlight[]>([]);
  const [shareOpen, setShareOpen] = useState(false);
  const [posts, setPosts] = useState<OwnPost[] | null>(null);

  useEffect(() => {
    if (searchParams.get("share") === "1") setShareOpen(true);
    const fromParam = searchParams.get("tab");
    if (fromParam) setTab(profileTabFromParam(fromParam));
  }, [searchParams]);

  useEffect(() => {
    void fetchProfile().then((result) => {
      if (result.ok) setProfile(result.value);
    });
    void ownLiftHighlights(header.settings.units, today).then(setLifts);
  }, [header.settings.units, today]);

  const loadPosts = useCallback(() => {
    void fetchOwnPosts().then((result) => {
      if (result.ok) setPosts(result.value);
    });
  }, []);
  useEffect(() => loadPosts(), [loadPosts]);

  const displayName = profile?.displayName ?? null;
  const bio = profile?.bio ?? null;
  const handle = header.username ? `@${header.username}` : null;
  const gymLine = header.defaultGym
    ? `${header.defaultGym.name} · ${header.thisWeek} of ${header.weeklyTarget} this week`
    : null;

  return (
    <main className="flex min-w-0 w-full flex-1 flex-col">
      {/* Back, then the profile's actions in the top bar (#978): no title, the
          name sits centered under the avatar below. */}
      <header className="sticky top-(--top-inset) z-10 isolate flex w-full items-center gap-1 px-4 pt-3 pb-3">
        <div aria-hidden="true" className="floating-header-backdrop" />
        <BackLink href="/home" label="Friends" />
        <div className="flex min-w-0 flex-1 items-center justify-end gap-1">
          {header.sharePrivate && (
            <span
              className="flex min-h-11 min-w-9 items-center justify-center"
              aria-label="Private profile"
            >
              <Lock
                className="h-5 w-5 text-zinc-500 dark:text-zinc-400"
                strokeWidth={1.75}
                aria-hidden="true"
              />
            </span>
          )}
          <Link href="/friends" aria-label="Add friend" data-ripple className={FLOATING_BUTTON}>
            <UserPlus className={ICON} strokeWidth={1.75} aria-hidden="true" />
          </Link>
          <button
            type="button"
            aria-label="Share profile"
            data-ripple
            className={FLOATING_BUTTON}
            onClick={() => setShareOpen(true)}
          >
            <Send className={ICON} strokeWidth={1.75} aria-hidden="true" />
          </button>
          <Link
            href="/profile/settings/account"
            aria-label="Edit profile"
            data-ripple
            className={FLOATING_BUTTON}
          >
            <Pencil className={ICON} strokeWidth={1.75} aria-hidden="true" />
          </Link>
          <Link
            href="/profile/settings?from=profile"
            aria-label="Settings"
            data-ripple
            className={FLOATING_BUTTON}
          >
            <Settings className={ICON} strokeWidth={1.75} aria-hidden="true" />
          </Link>
        </div>
      </header>

      <div className="flex w-full flex-col gap-3 px-4 pt-1">
        <div className="flex flex-col items-center gap-1 text-center">
          <Avatar
            username={header.username}
            avatar={header.avatar}
            className="mb-1 h-[76px] w-[76px] text-[32px]"
          />
          <h1 className="text-2xl font-bold tracking-[-0.02em]">
            {displayName ?? handle ?? "You"}
          </h1>
          {displayName && handle && (
            <p className="text-[15px] text-zinc-500 dark:text-zinc-500">{handle}</p>
          )}
          {bio && <p className="text-sm text-zinc-600 dark:text-zinc-400">{bio}</p>}
          {gymLine && (
            <Link href="/profile/settings/gyms" className="text-sm font-medium text-accent">
              🏋️ {gymLine}
            </Link>
          )}
          <div className="mt-2">
            <ProfileWeekDiscs days={header.weekDays} />
          </div>
        </div>

        <ProfileStatCard
          workouts={header.workoutCount}
          friends={header.friendCount}
          streakWeeks={header.streakWeeks}
        />

        <ProfileLiftHighlights lifts={lifts} />

        <ProfileSegments active={tab} onChange={setTab} />
      </div>
      <div className="flex flex-1 flex-col pt-3 pb-6">
        {tab === "posts" && <ProfilePostCards posts={posts} onPosted={loadPosts} />}
        {tab === "records" && <ProfileRecordsTab mode="own" />}
        {tab === "body" && <ProfileBodyTab />}
      </div>
      <ShareProfileSheet open={shareOpen} onClose={() => setShareOpen(false)} />
    </main>
  );
}
