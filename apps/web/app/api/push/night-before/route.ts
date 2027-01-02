import { readJsonBody, unauthenticatedOrThrow } from "@/lib/api/route-helpers";
import { withUserDb } from "@/lib/db/user-scoped";
import {
  type NightBeforeFirePayload,
  nightBeforeFireUrl,
  parseNightBeforeSchedule,
} from "@/lib/pwa/night-before-push";
import { configureWebPush } from "@/lib/pwa/web-push-server";
import { scheduleJob, schedulerConfigured } from "@/lib/scheduler";
import { nightBeforePushes, pushSubscriptions } from "@jim/db";
import { and, eq, notInArray } from "drizzle-orm";
import { NextResponse } from "next/server";

/**
 * Replaces the signed-in user's "Tomorrow's workout" reminders (issue #1036)
 * with the week the phone just planned. A reminder that's new or moved gets
 * a delayed callback at its `remind_at`; one that's unchanged is already
 * queued, and one that dropped out (a sick day, a changed program) loses its
 * row, so its earlier callback finds nothing and sends nothing (ADR-014).
 *
 * An empty list clears them all. 503 when the scheduler or VAPID isn't
 * configured, 404 when `endpoint` isn't one of the user's subscriptions.
 */
export async function POST(request: Request) {
  const parsed = await readJsonBody(request);
  if (!parsed.ok) return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  const schedule = parseNightBeforeSchedule(parsed.body, new Date());
  if (!schedule) return NextResponse.json({ error: "Invalid reminders" }, { status: 400 });

  if (!schedulerConfigured() || !configureWebPush()) {
    return NextResponse.json({ error: "Night-before push is not configured" }, { status: 503 });
  }

  try {
    const scheduled = await withUserDb(async (tx, userId) => {
      const [subscription] = await tx
        .select({ endpoint: pushSubscriptions.endpoint })
        .from(pushSubscriptions)
        .where(
          and(
            eq(pushSubscriptions.userId, userId),
            eq(pushSubscriptions.endpoint, schedule.endpoint),
          ),
        );
      if (!subscription) return false;

      const keep = schedule.reminders.map((reminder) => reminder.forDay);
      await tx
        .delete(nightBeforePushes)
        .where(
          keep.length === 0
            ? eq(nightBeforePushes.userId, userId)
            : and(eq(nightBeforePushes.userId, userId), notInArray(nightBeforePushes.forDay, keep)),
        );
      const existing = new Map(
        (await tx.select().from(nightBeforePushes).where(eq(nightBeforePushes.userId, userId))).map(
          (row) => [row.forDay, row],
        ),
      );

      const fireUrl = nightBeforeFireUrl(request.url);
      for (const reminder of schedule.reminders) {
        const row = existing.get(reminder.forDay);
        const moved = !row || row.remindAt.getTime() !== reminder.remindAt.getTime();
        const same =
          row &&
          !moved &&
          row.endpoint === schedule.endpoint &&
          row.title === reminder.title &&
          row.body === reminder.body &&
          row.routineId === reminder.routineId;
        if (same) continue;

        const values = {
          routineId: reminder.routineId,
          endpoint: schedule.endpoint,
          remindAt: reminder.remindAt,
          title: reminder.title,
          body: reminder.body,
        };
        await tx
          .insert(nightBeforePushes)
          .values({ userId, forDay: reminder.forDay, ...values })
          .onConflictDoUpdate({
            target: [nightBeforePushes.userId, nightBeforePushes.forDay],
            set: values,
          });
        // New text at the same time rides the callback already queued.
        if (!moved) continue;
        // Inside the transaction on purpose: if publishing fails, the rows
        // roll back too and the phone's next post tries again.
        const body: NightBeforeFirePayload = {
          userId,
          forDay: reminder.forDay,
          remindAt: reminder.remindAt.toISOString(),
        };
        await scheduleJob({
          url: fireUrl,
          body,
          notBefore: Math.ceil(reminder.remindAt.getTime() / 1000),
          retries: 1,
        });
      }
      return true;
    });
    if (!scheduled) {
      return NextResponse.json({ error: "Unknown push subscription" }, { status: 404 });
    }
    return new NextResponse(null, { status: 204 });
  } catch (error) {
    return unauthenticatedOrThrow(error);
  }
}

/** Clears every pending reminder (the switch was turned off, or notifications were). */
export async function DELETE() {
  try {
    await withUserDb(async (tx, userId) => {
      await tx.delete(nightBeforePushes).where(eq(nightBeforePushes.userId, userId));
    });
    return new NextResponse(null, { status: 204 });
  } catch (error) {
    return unauthenticatedOrThrow(error);
  }
}
