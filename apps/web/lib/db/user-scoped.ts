import { createClient as createSupabaseServerClient } from "@/lib/supabase/server";
import { type Db, type DbOrTx, createDb, runAsUser } from "@jim/db";

export class UnauthenticatedError extends Error {
  constructor() {
    super("No authenticated session");
  }
}

/**
 * Set directly in Vercel's Environment Variables settings (see
 * .env.example) — Supabase's pooler/transaction-mode connection string,
 * not the Supabase marketplace integration's auto-generated var, which is
 * tied to the storage resource's name and changes if it's reconfigured.
 */
function databaseUrl(): string {
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error("DATABASE_URL is required (see .env.example)");
  }
  return url;
}

let db: Db | undefined;
function getDb(): Db {
  db ??= createDb(databaseUrl());
  return db;
}

/**
 * Runs `fn` inside a Postgres transaction impersonating the verified
 * session's user, so RLS is the actual enforcement boundary (ADR-005/006)
 * rather than an application-layer WHERE clause — the same guarantee
 * PostgREST gives you, done by hand because the sync routes need Drizzle's
 * transactional, conditionally-guarded upserts, which PostgREST can't express.
 *
 * `getClaims()` verifies the JWT signature via Supabase's JWKS endpoint
 * before this ever runs, so the id being impersonated here is not
 * client-supplied — only the already-authenticated request's own id.
 */
export async function withUserDb<T>(
  fn: (tx: DbOrTx, userId: string, email: string) => Promise<T>,
  options: { exclusive?: boolean; readOnly?: boolean } = {},
): Promise<T> {
  const { userId, email } = await verifiedUser();
  return runAsUser(getDb(), userId, (tx) => fn(tx, userId, email), options);
}

/**
 * The verified session's user id and email, or UnauthenticatedError. For a
 * route that runs several transactions side by side (the Friends feed,
 * #954): verify once, then `withVerifiedUserDb` each.
 */
export async function verifiedUser(): Promise<{ userId: string; email: string }> {
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.auth.getClaims();
  const userId = data?.claims.sub;
  if (!userId) {
    throw new UnauthenticatedError();
  }
  // Only settings' ensureUserRow actually needs this; sync's push/pull
  // never touch it, so its absence (as in their test mocks) can't regress them.
  const email = data?.claims.email ?? "";
  return { userId, email };
}

/**
 * `withUserDb` for callers that already hold a verified user id without a
 * session cookie — the QStash-signed rest-timer callback
 * (app/api/push/rest-timer/fire/route.ts), whose body this server itself
 * wrote when the signed-in user started the rest. RLS still applies. Never
 * pass an id that hasn't been through signature verification.
 */
export function withVerifiedUserDb<T>(
  userId: string,
  fn: (tx: DbOrTx) => Promise<T>,
  options: { readOnly?: boolean } = {},
): Promise<T> {
  return runAsUser(getDb(), userId, fn, options);
}

/**
 * The server's own connection, outside any user's RLS: only for the few
 * reads a signed-out request may make, each narrowed to what it returns. The
 * one today is a share link by its id, for its preview and its read-only page
 * (lib/sharing/preview.ts).
 */
export function serviceDb(): Db {
  return getDb();
}
