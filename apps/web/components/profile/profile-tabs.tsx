"use client";

import { Grid3x3, Scale, Trophy } from "@/components/icons/solar";
import { SEGMENTED_TRACK, segmentClass } from "@/components/routines/plan-nav";

export type ProfileTab = "posts" | "records" | "body";

const TABS: readonly { id: ProfileTab; label: string; Icon: typeof Grid3x3 }[] = [
  { id: "posts", label: "Posts", Icon: Grid3x3 },
  { id: "records", label: "Records", Icon: Trophy },
  { id: "body", label: "Body", Icon: Scale },
];

export function ProfileTabs({
  active,
  onChange,
  showBody,
}: {
  active: ProfileTab;
  onChange: (tab: ProfileTab) => void;
  showBody: boolean;
}) {
  const tabs = showBody ? TABS : TABS.filter((tab) => tab.id !== "body");
  return (
    <div
      role="tablist"
      aria-label="Profile"
      className="flex w-full min-w-0 border-b border-zinc-200 dark:border-zinc-800"
    >
      {tabs.map(({ id, label, Icon }) => (
        <button
          key={id}
          type="button"
          role="tab"
          aria-selected={active === id}
          aria-label={label}
          onClick={() => onChange(id)}
          className={`flex min-h-11 flex-1 items-center justify-center border-b-2 ${
            active === id
              ? "border-zinc-950 text-zinc-950 dark:border-zinc-50 dark:text-zinc-50"
              : "border-transparent text-zinc-400 dark:text-zinc-600"
          }`}
        >
          <Icon className="h-5 w-5" strokeWidth={1.75} aria-hidden="true" />
        </button>
      ))}
    </div>
  );
}

const SEGMENT_LABELS: Record<ProfileTab, string> = {
  posts: "Posts",
  records: "Records",
  body: "Body",
};

/**
 * Your own profile's tabs as a labelled segmented control (#978), the same
 * track as Plan's. A friend's profile keeps the icon tabs above.
 */
export function ProfileSegments({
  active,
  onChange,
}: {
  active: ProfileTab;
  onChange: (tab: ProfileTab) => void;
}) {
  return (
    <div role="tablist" aria-label="Profile" className={SEGMENTED_TRACK}>
      {(Object.keys(SEGMENT_LABELS) as ProfileTab[]).map((id) => (
        <button
          key={id}
          type="button"
          role="tab"
          aria-selected={active === id}
          onClick={() => onChange(id)}
          className={segmentClass(active === id)}
        >
          {SEGMENT_LABELS[id]}
        </button>
      ))}
    </div>
  );
}
