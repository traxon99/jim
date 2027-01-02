import { withVerifiedUserDb } from "@/lib/db/user-scoped";
import { isNightBeforeFirePayload, nightBeforeFireUrl } from "@/lib/pwa/night-before-push";
import { nightBeforeMessage } from "@/lib/pwa/notifications";
import { fanOutPush } from "@/lib/pwa/send-push";
import { configureWebPush, webpush } from "@/lib/pwa/web-push-server";
import { verifyScheduledRequest } from "@/lib/scheduler";
import { nightBeforePushes, pushSubscriptions, sessions, sickDays, users } from "@jim/db";
import { and, eq, gte, isNotNull, isNull } from "drizzle-orm";
import { NextResponse } from "next/server";

/** A routine done within this long before the reminder was done early. */
const TRAINED_EARLY_MS = 20 * 60 * 60 * 1000;

/**
 * The delayed callback for a "Tomorrow's workout" reminder scheduled by
 * POST /api/push/night-before (issue #1036), authenticated like the other
 * fire routes. Sends only while the row still holds the same `remind_at`,
 * the switch is still on, the day isn't marked sick and the routine wasn't
 * already done that day; the row is consumed either way. Every no-op
 * answers 2xx so the scheduler doesn't retry it.
 */
export async function POST(request: Request) {
  const rawBody = await request.text();
  const rejected = await verifyScheduledRequest(request, rawBody, nightBeforeFireUrl(request.url));
  if (rejected) return rejected;

  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  if (!isNightBeforeFirePayload(body)) {
    return NextResponse.json({ error: "Invalid payload" }, { status: 400 });
  }
  if (!configureWebPush()) return new NextResponse(null, { status: 204 });

  const { userId, forDay } = body;
  const remindAt = new Date(body.remindAt);
  const due = await withVerifiedUserDb(userId, async (tx) => {
    const matches = and(
      eq(nightBeforePushes.userId, userId),
      eq(nightBeforePushes.forDay, forDay),
      eq(nightBeforePushes.remindAt, remindAt),
    );
    const [pending] = await tx.select().from(nightBeforePushes).where(matches);
    if (!pending) return undefined;
    await tx.delete(nightBeforePushes).where(matches);

    const [user] = await tx
      .select({ on: users.pushNightBefore })
      .from(users)
      .where(eq(users.id, userId));
    if (!user?.on) return undefined;

    // Marked sick after the phone planned the week.
    const [sick] = await tx
      .select({ id: sickDays.id })
      .from(sickDays)
      .where(
        and(eq(sickDays.userId, userId), eq(sickDays.day, forDay), isNull(sickDays.deletedAt)),
      );
    if (sick) return undefined;

    // Done early, and synced, since the phone last planned.
    if (pending.routineId) {
      const [early] = await tx
        .select({ id: sessions.id })
        .from(sessions)
        .where(
          and(
            eq(sessions.userId, userId),
            eq(sessions.routineId, pending.routineId),
            isNotNull(sessions.endedAt),
            isNull(sessions.deletedAt),
            gte(sessions.startedAt, new Date(remindAt.getTime() - TRAINED_EARLY_MS)),
          ),
        );
      if (early) return undefined;
    }

    const [subscription] = await tx
      .select({
        endpoint: pushSubscriptions.endpoint,
        p256dh: pushSubscriptions.p256dh,
        auth: pushSubscriptions.auth,
      })
      .from(pushSubscriptions)
      .where(
        and(eq(pushSubscriptions.userId, userId), eq(pushSubscriptions.endpoint, pending.endpoint)),
      );
    if (!subscription) return undefined;
    return { subscription, message: nightBeforeMessage(pending.title, pending.body) };
  });
  if (!due) return new NextResponse(null, { status: 204 });

  const { subscription, message } = due;
  const result = await fanOutPush([subscription], message, (sub, payload) =>
    webpush.sendNotification(
      { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
      payload,
      // Past bedtime it's noise; three hours covers a phone briefly offline.
      { TTL: 3 * 60 * 60, topic: "jim-night-before", urgency: "normal" },
    ),
  );
  if (result.expired.length > 0) {
    await withVerifiedUserDb(userId, (tx) =>
      tx
        .delete(pushSubscriptions)
        .where(
          and(
            eq(pushSubscriptions.userId, userId),
            eq(pushSubscriptions.endpoint, subscription.endpoint),
          ),
        ),
    );
  }
  if (result.failed > 0) console.error("[night-before-push] Push service rejected the send.");
  return new NextResponse(null, { status: 204 });
}
