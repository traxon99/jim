import { CardText, ListScreen } from "@/components/list-screen";
import { useLive } from "@/lib/db/use-live";
import type {
  ExerciseRow,
  PersonalRecordRow,
  SessionExerciseRow,
  SessionRow,
  SetRow,
} from "@/lib/rows";
import { type Settings, useSettings } from "@/lib/settings";
import { useToday } from "@/lib/use-today";
import {
  type SessionListEntry,
  buildSessionListEntries,
  formatCompact,
  formatMinutes,
  groupSessionsByWeek,
  summarizeWeek,
} from "@jim/core";

const DAY = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  month: "short",
  day: "numeric",
});

const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;

function minutesOf(entry: SessionListEntry): number {
  return entry.endedAt ? (entry.endedAt.getTime() - entry.startedAt.getTime()) / 60_000 : 0;
}

function totals(
  { minutes, volume, prs }: { minutes: number; volume: number; prs: number },
  { units }: Settings,
): (string | null)[] {
  return [
    minutes > 0 ? formatMinutes(minutes) : null,
    volume > 0 ? `${formatCompact(volume)} ${units}` : null,
    prs > 0 ? count(prs, "PR") : null,
  ];
}

const line = (parts: (string | null)[]) => parts.filter(Boolean).join(" · ");

export default function History() {
  const settings = useSettings();
  const today = useToday();
  const entries = useLive(
    ["sessions", "sessionExercises", "exercises", "sets", "personalRecords"],
    async (store) => {
      const [sessions, sessionExercises, exercises, sets, records] = await Promise.all([
        store.all<SessionRow>("sessions"),
        store.all<SessionExerciseRow>("sessionExercises"),
        store.all<ExerciseRow>("exercises"),
        store.all<SetRow>("sets"),
        store.all<PersonalRecordRow>("personalRecords"),
      ]);
      return buildSessionListEntries(sessions, sessionExercises, exercises, sets, records).sort(
        (a, b) => b.startedAt.getTime() - a.startedAt.getTime(),
      );
    },
  );

  const sections =
    entries &&
    groupSessionsByWeek(entries, settings.weekStart, today).map((week) => {
      const summary = summarizeWeek(week.sessions);
      return {
        key: week.start.toISOString(),
        title: week.label,
        detail: line([count(summary.workouts, "workout"), ...totals(summary, settings)]),
        data: week.sessions,
      };
    });

  return (
    <ListScreen
      sections={sections}
      empty="No workouts yet"
      renderCard={(entry) => (
        <CardText
          title={entry.name ?? "Workout"}
          detail={line([
            DAY.format(entry.startedAt),
            count(entry.setCount, "set"),
            ...totals(
              { minutes: minutesOf(entry), volume: entry.totalVolume, prs: entry.prCount },
              settings,
            ),
          ])}
        />
      )}
    />
  );
}
