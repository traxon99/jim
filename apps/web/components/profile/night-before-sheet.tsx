"use client";

import { FloatingCard } from "@/components/floating-card";
import { CloseButton } from "@/components/icon-button";
import { Moon } from "@/components/icons/solar";
import { SECTION_LABEL } from "@/components/page-header";
import { SEGMENTED_TRACK_BASE, segmentClass } from "@/components/routines/plan-nav";
import { RoutineIconTile } from "@/components/routines/routine-icon";
import { SWITCH_CLASS } from "@/components/switch-class";
import type { SettingsRow } from "@/lib/db/schema";
import type { NightBeforePlan } from "@/lib/programs/night-before";
import {
  DEFAULT_REMINDER_TIME,
  type ReminderTime,
  formatReminderTime,
  formatReminderValue,
  parseReminderTime,
} from "@jim/core";

const WEEKDAYS = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];
const ROW = "flex min-h-14 items-center gap-3 px-4";
const ROW_DIVIDER = "border-t border-zinc-200/80 dark:border-zinc-800";

/** The Remind at row's value: "Night before · ~8 PM" for Smart, else the set time. */
export function nightBeforeValue(stored: string | null, smart: ReminderTime | undefined): string {
  const set = parseReminderTime(stored);
  if (set) return `Night before · ${formatReminderTime(set)}`;
  return `Night before · ~${formatReminderTime(smart ?? DEFAULT_REMINDER_TIME)}`;
}

/** "8:00 PM" for a row, always with minutes so the column lines up. */
function rowTime(date: Date): string {
  return date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

/**
 * Settings → Notifications → Tomorrow's workout → Remind at (issue #1036):
 * Smart or a set time, the week's reminders the program gives, and whether
 * they carry the lead PRP target.
 */
export function NightBeforeSheet({
  settings,
  plan,
  onSave,
  onClose,
}: {
  settings: SettingsRow;
  plan: NightBeforePlan | undefined;
  onSave: (patch: Partial<Pick<SettingsRow, "nightBeforeTime" | "nightBeforePrp">>) => void;
  onClose: () => void;
}) {
  const set = parseReminderTime(settings.nightBeforeTime);
  const smart = set === null;
  const smartTime = plan?.smartTime ?? DEFAULT_REMINDER_TIME;
  const shown = set ?? smartTime;

  return (
    <FloatingCard labelledBy="night-before-title" onClose={onClose} anchor="bottom">
      {(close) => (
        <div className="flex min-h-0 flex-1 flex-col bg-background">
          <div className="flex touch-none items-center justify-between gap-3 px-[22px] pt-5 pb-2">
            <h2
              id="night-before-title"
              className="text-xl leading-tight font-bold tracking-[-0.01em]"
            >
              Tomorrow's workout
            </h2>
            <CloseButton onClick={close} />
          </div>

          <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto overscroll-contain px-3 pb-4">
            <fieldset className={`${SEGMENTED_TRACK_BASE} grid-cols-2`}>
              <legend className="sr-only">Reminder time</legend>
              <button
                type="button"
                aria-pressed={smart}
                onClick={() => onSave({ nightBeforeTime: null })}
                className={`press ${segmentClass(smart)}`}
              >
                Smart
              </button>
              <button
                type="button"
                aria-pressed={!smart}
                onClick={() => {
                  if (smart) onSave({ nightBeforeTime: formatReminderValue(smartTime) });
                }}
                className={`press ${segmentClass(!smart)}`}
              >
                Set time
              </button>
            </fieldset>

            <div className="surface flex items-center gap-3.5 p-4">
              <span
                aria-hidden="true"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-control bg-zinc-900/[0.07] dark:bg-white/[0.12]"
              >
                <Moon className="h-6 w-6" strokeWidth={1.75} />
              </span>
              {smart ? (
                <span className="text-[28px] leading-tight font-bold tracking-[-0.02em]">
                  ~{formatReminderTime(smartTime)}
                </span>
              ) : (
                <input
                  type="time"
                  aria-label="Reminder time"
                  value={formatReminderValue(shown)}
                  onChange={(event) => {
                    const next = parseReminderTime(event.target.value);
                    if (next) onSave({ nightBeforeTime: formatReminderValue(next) });
                  }}
                  className="min-h-11 min-w-0 flex-1 bg-transparent text-[28px] leading-tight font-bold tracking-[-0.02em]"
                />
              )}
            </div>

            {plan && plan.reminders.length > 0 && (
              <section className="flex flex-col gap-2">
                <h3 className={`${SECTION_LABEL} px-2.5 pt-1.5`}>Coming up</h3>
                <div className="surface flex flex-col overflow-hidden px-0! py-1!">
                  {plan.reminders.map((reminder, index) => (
                    <div key={reminder.forDay} className={`${ROW} ${index > 0 ? ROW_DIVIDER : ""}`}>
                      <span className="w-8 shrink-0 text-xs font-semibold tracking-wide text-zinc-500 dark:text-zinc-400">
                        {WEEKDAYS[reminder.remindAt.getDay()]}
                      </span>
                      <RoutineIconTile
                        shape={reminder.routine.iconShape}
                        color={reminder.routine.iconColor}
                        size="sm"
                      />
                      <span className="flex min-w-0 flex-1 flex-col py-2">
                        <span className="truncate text-base font-medium">
                          {reminder.routine.name}
                        </span>
                        {reminder.target && (
                          <span className="truncate text-[13px] text-zinc-500 dark:text-zinc-400">
                            {reminder.target}
                          </span>
                        )}
                      </span>
                      <span className="shrink-0 text-[15px] text-zinc-500 tabular-nums dark:text-zinc-400">
                        {rowTime(reminder.remindAt)}
                      </span>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {settings.dprEnabled && (
              <section className="flex flex-col gap-2">
                <h3 className={`${SECTION_LABEL} px-2.5 pt-1.5`}>Include</h3>
                <div className="surface flex flex-col overflow-hidden px-0! py-1!">
                  <label className={`${ROW} justify-between`}>
                    <span className="text-base">PRP targets</span>
                    <input
                      type="checkbox"
                      role="switch"
                      aria-checked={settings.nightBeforePrp !== false}
                      checked={settings.nightBeforePrp !== false}
                      onChange={(event) => onSave({ nightBeforePrp: event.target.checked })}
                      className={SWITCH_CLASS}
                    />
                  </label>
                </div>
              </section>
            )}
          </div>
        </div>
      )}
    </FloatingCard>
  );
}
