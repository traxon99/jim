import { Flame } from "@/components/icons/solar";

/** Workouts · Streak · Friends in one card under the profile name (#978). */
export function ProfileStatCard({
  workouts,
  friends,
  streakWeeks,
}: {
  workouts: number;
  friends: number;
  streakWeeks: number;
}) {
  return (
    <dl className="surface grid grid-cols-3 divide-x divide-zinc-900/10 py-3 text-center dark:divide-white/10">
      <Stat label="Workouts">{workouts}</Stat>
      <Stat label="Streak">
        {streakWeeks > 0 && (
          <Flame
            className="h-[18px] w-[18px] self-center text-orange-600 dark:text-orange-400"
            strokeWidth={1.75}
            aria-hidden="true"
          />
        )}
        {streakWeeks}
        {streakWeeks > 0 && (
          <span className="text-sm font-semibold text-zinc-500 dark:text-zinc-500">wk</span>
        )}
      </Stat>
      <Stat label="Friends">{friends}</Stat>
    </dl>
  );
}

function Stat({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col-reverse items-center gap-0.5 px-1">
      <dt className="text-[13px] font-medium text-zinc-500 dark:text-zinc-500">{label}</dt>
      <dd className="flex items-baseline gap-1 text-2xl font-bold tabular-nums tracking-[-0.02em]">
        {children}
      </dd>
    </div>
  );
}
