import { withVerifiedUserDb } from "@/lib/db/user-scoped";
import { restCompleteMessage } from "@/lib/pwa/notifications";
import { isRestTimerFirePayload, restTimerFireUrl } from "@/lib/pwa/rest-timer-push";
import { fanOutPush } from "@/lib/pwa/send-push";
import { configureWebPush, webpush } from "@/lib/pwa/web-push-server";
import { verifyScheduledRequest } from "@/lib/scheduler";
import { pushSubscriptions, restTimerPushes, users } from "@jim/db";
import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";

/**
 * QStash's delayed callback for a rest period scheduled by
 * POST /api/push/rest-timer (docs/DECISIONS.md ADR-014). No session cookie
 * reaches here (proxy.ts lets this path through); the QStash signature over
 * the body, and the URL it was published to, is what authenticates it, and the body's userId is the one this
 * server wrote when the signed-in user started the rest.
 *
 * Sends only if the user's pending rest still ends at the same instant: a
 * skipped rest has no row, a restarted one has a different `ends_at`. Either
 * way this answers 2xx so QStash doesn't retry a deliberate no-op. So does
 * a user who turned the Rest timer notification off.
 */
export async function POST(request: Request) {
  const rawBody = await request.text();
  // QStash's signature, or the self-hosted scheduler's (#897).
  const rejected = await verifyScheduledRequest(request, rawBody, restTimerFireUrl(request.url));
  if (rejected) return rejected;

  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  if (!isRestTimerFirePayload(body)) {
    return NextResponse.json({ error: "Invalid payload" }, { status: 400 });
  }
  if (!configureWebPush()) return new NextResponse(null, { status: 204 });

  const { userId } = body;
  const subscription = await withVerifiedUserDb(userId, async (tx) => {
    const [pending] = await tx
      .delete(restTimerPushes)
      .where(
        and(eq(restTimerPushes.userId, userId), eq(restTimerPushes.endsAt, new Date(body.endsAt))),
      )
      .returning({ endpoint: restTimerPushes.endpoint });
    if (!pending) return undefined;
    // Settings → Notifications → Rest timer (issue #668).
    const [user] = await tx
      .select({ on: users.pushRestTimer })
      .from(users)
      .where(eq(users.id, userId));
    if (!user?.on) return undefined;
    const [row] = await tx
      .select({
        endpoint: pushSubscriptions.endpoint,
        p256dh: pushSubscriptions.p256dh,
        auth: pushSubscriptions.auth,
      })
      .from(pushSubscriptions)
      .where(
        and(eq(pushSubscriptions.userId, userId), eq(pushSubscriptions.endpoint, pending.endpoint)),
      );
    return row;
  });
  if (!subscription) return new NextResponse(null, { status: 204 });

  const result = await fanOutPush([subscription], restCompleteMessage(), (sub, payload) =>
    webpush.sendNotification(
      { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
      payload,
      // High urgency so a phone in power-saving still wakes for it; a short
      // TTL because a "rest complete" that arrives minutes late is just noise.
      { TTL: 60, topic: "jim-rest-timer", urgency: "high" },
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
  if (result.failed > 0) console.error("[rest-timer-push] Push service rejected the send.");
  return new NextResponse(null, { status: 204 });
}
