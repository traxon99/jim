// postbuild step (see package.json), after generate-sw.mjs. Sends the
// "Jim updated" Web Push to every device whose user has What's new on, only
// for a new note, and at most once a day (issue #668) unless the user picked
// every deploy (issue #702), which is what lets it
// arrive while Jim is closed: the push service wakes each device's service
// worker, and public/sw.template.js shows the notification.
//
// Production deploys only. Preview builds share the production database
// (same reasoning as prebuild.ts), and a local `pnpm build` must never
// push to real users. "Production" is VERCEL_ENV or, on any other host,
// JIM_DEPLOY_ENV (issue #895). The self-hosted stack has no build step with
// database access, so its `migrate` service runs this script after migrating. Never fails the build: a deploy matters more than
// its notification.
import { isProductionDeploy } from "@jim/core/deploy-env";
import postgres from "postgres";
import {
  LATEST_RELEASE_NOTE,
  type ReleasePushAudience,
  releasePushMessage,
  shouldSendReleasePush,
} from "../lib/pwa/notifications";
import { type StoredSubscription, fanOutPush } from "../lib/pwa/send-push";
import { configureWebPush, webpush } from "../lib/pwa/web-push-server";

async function main() {
  if (!isProductionDeploy(process.env)) {
    console.log("[release-push] Not a production deploy; skipping.");
    return;
  }

  if (!configureWebPush()) {
    console.log("[release-push] VAPID keys not configured (see .env.example); skipping.");
    return;
  }

  // The migration role (not the per-user RLS path the API uses): this is
  // the one reader that legitimately needs every user's subscriptions.
  const url = process.env.MIGRATE_DATABASE_URL || process.env.DATABASE_URL;
  if (!url) {
    console.log("[release-push] No database URL; skipping.");
    return;
  }

  const sql = postgres(url, { max: 1, prepare: false, ssl: "prefer", onnotice: () => {} });
  try {
    // Claimed before sending, under a lock, so two builds finishing together
    // can't both send. A send that then fails isn't retried: it's only news.
    // Each audience has its own last push: every-deploy users get each new
    // note, the rest at most one a day.
    const audiences = await sql.begin(async (tx) => {
      await tx`LOCK TABLE release_pushes IN EXCLUSIVE MODE`;
      const now = new Date();
      const claimed: ReleasePushAudience[] = [];
      for (const audience of ["daily", "every_deploy"] as const) {
        const [last] = await tx<{ note: string; sentAt: Date }[]>`
          SELECT note, sent_at AS "sentAt" FROM release_pushes
          WHERE audience = ${audience}
          ORDER BY sent_at DESC LIMIT 1
        `;
        if (!shouldSendReleasePush(LATEST_RELEASE_NOTE, last, now, audience)) continue;
        await tx`INSERT INTO release_pushes (note, audience) VALUES (${LATEST_RELEASE_NOTE}, ${audience})`;
        claimed.push(audience);
      }
      return claimed;
    });
    if (audiences.length === 0) {
      console.log("[release-push] Same note, or one already sent in the last day; skipping.");
      return;
    }

    const subscriptions = await sql<StoredSubscription[]>`
      SELECT s.endpoint, s.p256dh, s.auth
      FROM push_subscriptions s JOIN users u ON u.id = s.user_id
      WHERE u.push_whats_new
        AND (CASE WHEN u.push_whats_new_every_deploy THEN 'every_deploy' ELSE 'daily' END)
          IN ${sql(audiences)}
    `;
    const result = await fanOutPush(subscriptions, releasePushMessage(), (sub, payload) =>
      webpush.sendNotification(
        { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
        payload,
        // Topic: a device that's offline gets only the newest release push,
        // not one per deploy it missed. TTL: after a day it's stale news.
        { TTL: 60 * 60 * 24, topic: "jim-release", urgency: "normal" },
      ),
    );
    if (result.expired.length > 0) {
      await sql`DELETE FROM push_subscriptions WHERE endpoint IN ${sql(result.expired)}`;
    }
    console.log(
      `[release-push] Sent ${result.sent}, failed ${result.failed}, removed ${result.expired.length} expired.`,
    );
  } finally {
    await sql.end();
  }
}

main().catch((error) => {
  console.error("[release-push] Failed; the deploy continues without it:", error);
});
