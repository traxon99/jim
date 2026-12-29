import type { WeekDay } from "@/lib/home/stats";

const DAY_LETTER = ["S", "M", "T", "W", "T", "F", "S"];
const DAY_NAME: Intl.DateTimeFormatOptions = { weekday: "long" };

/**
 * This week as seven day discs under the profile name (#978), the History
 * calendar's language: a trained day fills with the accent, today is ringed.
 * Replaces the thin progress ring that sat around the avatar.
 */
export function ProfileWeekDiscs({ days }: { days: readonly WeekDay[] }) {
  const trained = days.filter((day) => day.trained).length;
  return (
    <ol
      aria-label={`This week, ${trained} of ${days.length} days trained`}
      className="flex gap-1.5"
    >
      {days.map((day) => {
        const tone = day.trained
          ? "bg-accent text-accent-foreground"
          : day.isToday
            ? "text-zinc-950 shadow-[inset_0_0_0_1.5px_currentColor] dark:text-zinc-50"
            : "bg-zinc-900/[0.07] text-zinc-500 dark:bg-white/[0.12] dark:text-zinc-400";
        const ring =
          day.trained && day.isToday
            ? "ring-2 ring-accent ring-offset-2 ring-offset-background"
            : "";
        return (
          <li
            key={day.date.toISOString()}
            aria-label={`${day.date.toLocaleDateString(undefined, DAY_NAME)}${day.trained ? ", trained" : ""}${day.isToday ? ", today" : ""}`}
            className={`flex h-[26px] w-[26px] items-center justify-center rounded-full text-[11.5px] font-bold ${tone} ${ring}`}
          >
            <span aria-hidden="true">{DAY_LETTER[day.date.getDay()]}</span>
          </li>
        );
      })}
    </ol>
  );
}
