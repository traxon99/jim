import { defaultLiftingReportRange, isAdminRole } from "@jim/core";
import { deployCommitSha, deployHost, deployRegion } from "@jim/core/deploy-env";
import { type DbOrTx, users } from "@jim/db";
import {
  type AdminActionResult,
  type AdminActor,
  type AdminAuditEntry,
  type FailureSourceId,
  type FeedbackStateId,
  type FeedbackTypeId,
  type HealthOptions,
  OVERVIEW_RANGES,
  TELEMETRY_RANGES,
  adminRequestAppUpdate,
  adminRequestLocalReset,
  adminSetRole,
  adminSetSignInDisabled,
  adminUpdateProfile,
  adminUpdateSettings,
  listAdminUsers,
  loadAdminUser,
  loadAuditLog,
  loadFailureDetail,
  loadFailures,
  loadFeedback,
  loadHealth,
  loadLiftingReport,
  loadOverview,
  loadPerformance,
  pickRange,
  recordPasswordReset,
} from "@jim/db/admin";
import { createClient } from "@supabase/supabase-js";
import { eq, sql } from "drizzle-orm";
import type { UserContext } from "../context.js";

/**
 * The admin console as MCP tools (issue #811), mirroring /admin one to one
 * over the same shared logic (@jim/db/admin). server.ts only lists them for
 * an admin's session, and every call checks the role again here, so a role
 * taken away mid-session stops working at once. They run on the server's
 * own connection (like /admin), never on /v1, and every write is audited
 * with `via: "mcp"`. Like /admin they need a TOTP (aal2) sign-in, so only
 * an OAuth session that passed the code gets them, never a personal access
 * token.
 */

export const ADMIN_ONLY_MESSAGE = "Admins only.";
export const ADMIN_MFA_MESSAGE =
  "Admin tools need a sign-in with your authenticator code. Reconnect jim from your MCP client.";

/**
 * Throws unless the caller's account is an admin right now, signed in with
 * TOTP like /admin (ADR-023). A personal access token never qualifies.
 */
export async function requireAdmin(context: UserContext): Promise<void> {
  if (context.aal !== "aal2") throw new Error(ADMIN_MFA_MESSAGE);
  const [row] = await context.db
    .select({ role: users.role })
    .from(users)
    .where(eq(users.id, context.userId));
  if (!isAdminRole(row?.role)) throw new Error(ADMIN_ONLY_MESSAGE);
}

/** Whether an account is an admin, for deciding which tools to list. */
export async function isAdmin(db: DbOrTx, userId: string): Promise<boolean> {
  const [row] = await db.select({ role: users.role }).from(users).where(eq(users.id, userId));
  return isAdminRole(row?.role);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** An account by id, email or username, or a clear error. */
async function resolveAccount(db: DbOrTx, user: string): Promise<{ id: string; email: string }> {
  const term = user.trim();
  const where = UUID.test(term)
    ? eq(users.id, term)
    : sql`lower(${users.email}) = lower(${term}) OR lower(${users.username}) = lower(${term.replace(/^@/, "")})`;
  const rows = await db
    .select({ id: users.id, email: users.email })
    .from(users)
    .where(where)
    .limit(2);
  const [first] = rows;
  if (!first) throw new Error(`No account matches "${term}".`);
  return first;
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

export async function adminOverview(context: UserContext, input: { range?: string }) {
  await requireAdmin(context);
  const range = pickRange(OVERVIEW_RANGES, input.range, "30d");
  return { range: range.id, ...(await loadOverview(range, context.db)) };
}

export async function adminFailures(
  context: UserContext,
  input: { range?: string; source?: FailureSourceId; fingerprint?: string },
) {
  await requireAdmin(context);
  if (input.fingerprint) {
    const detail = await loadFailureDetail(input.fingerprint, context.db);
    if (!detail) throw new Error(`No failure group "${input.fingerprint}".`);
    return detail;
  }
  const range = pickRange(TELEMETRY_RANGES, input.range, "7d");
  return { range: range.id, ...(await loadFailures(range, input.source ?? null, context.db)) };
}

export async function adminPerformance(context: UserContext, input: { range?: string }) {
  await requireAdmin(context);
  const range = pickRange(TELEMETRY_RANGES, input.range, "7d");
  return { range: range.id, ...(await loadPerformance(range, context.db)) };
}

export async function adminFeedback(
  context: UserContext,
  input: { state?: FeedbackStateId; type?: FeedbackTypeId },
) {
  await requireAdmin(context);
  const result = await loadFeedback(
    { state: input.state ?? "open", type: input.type ?? null },
    context.db,
  );
  if (!result.ok) {
    throw new Error(
      result.reason === "not_configured"
        ? "GitHub feedback isn't set up on the MCP server (GITHUB_FEEDBACK_REPO, GITHUB_FEEDBACK_TOKEN)."
        : "GitHub didn't answer. Try again in a minute.",
    );
  }
  return result.items;
}

/**
 * Health as this server sees it: itself up, the web app probed. Host-neutral
 * (issue #895): Fly, or whatever JIM_HOST_NAME / JIM_REGION / JIM_GIT_SHA say
 * on a self-hosted box.
 */
export function mcpHealthOptions(
  env: Record<string, string | undefined> = process.env,
): HealthOptions {
  const region = deployRegion(env);
  const host = deployHost(env);
  const sha = deployCommitSha(env);
  return {
    self: { name: "jim-mcp", detail: region ? `${host} · ${region}` : host, state: "healthy" },
    peer: {
      name: "Web app",
      host: env.JIM_WEB_HOST_NAME || (host === "Fly" ? "Vercel" : host),
      origin: env.JIM_WEB_URL || null,
      path: "/api/healthz",
    },
    deploy: {
      version: env.FLY_IMAGE_REF?.split(":").pop() ?? env.JIM_APP_VERSION ?? "mcp",
      commit: sha?.slice(0, 7) ?? null,
      region,
      builtAt: env.JIM_BUILT_AT ?? null,
    },
  };
}

export async function adminHealth(context: UserContext, options = mcpHealthOptions()) {
  await requireAdmin(context);
  return loadHealth(context.db, options);
}

export async function adminListUsers(
  context: UserContext,
  input: { query?: string; sort?: "active" | "joined"; limit?: number },
) {
  await requireAdmin(context);
  return listAdminUsers(context.db, {
    query: input.query?.slice(0, 100),
    sort: input.sort,
    limit: input.limit,
  });
}

export async function adminGetUser(context: UserContext, input: { user: string }) {
  await requireAdmin(context);
  const account = await resolveAccount(context.db, input.user);
  return loadAdminUser(account.id, context.db);
}

/**
 * One user's lifting report (issue #934), the same numbers as the web PDF,
 * plus a link to download that PDF from /admin. Reads workout content, so
 * each call is written to the audit log with its range.
 */
export async function adminLiftingReport(
  context: UserContext,
  input: { user: string; from?: string; to?: string },
) {
  await requireAdmin(context);
  const account = await resolveAccount(context.db, input.user);
  const [row] = await context.db
    .select({ timeZone: users.timeZone })
    .from(users)
    .where(eq(users.id, account.id));
  const fallback = defaultLiftingReportRange(new Date(), row?.timeZone ?? undefined);
  const range = { from: input.from ?? fallback.from, to: input.to ?? fallback.to };
  const result = await loadLiftingReport(context.db, actor(context), account.id, range);
  if (!result.ok) throw new Error(result.error);
  const web = process.env.JIM_WEB_URL;
  const pdfUrl = web
    ? `${new URL(`/admin/users/${account.id}/report`, web)}?from=${range.from}&to=${range.to}`
    : null;
  return { account: result.account, report: result.report, pdfUrl };
}

export async function adminAuditLog(context: UserContext, input: { limit?: number }) {
  await requireAdmin(context);
  return loadAuditLog(context.db, input.limit);
}

// ---------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------

class DryRunRollback extends Error {
  constructor() {
    super("dry run rolled back");
  }
}

type AdminChange = {
  action: string;
  targetUserId: string | null;
  field: string | null;
  oldValue: unknown;
  newValue: unknown;
};

/**
 * Runs one shared admin write in a transaction and answers with the audit
 * rows it wrote, collected as they're recorded. A dry run does the same work
 * and rolls it back, so its preview can't drift from the real call.
 */
async function adminWrite(
  context: UserContext,
  dryRun: boolean,
  write: (tx: DbOrTx, actor: AdminActor) => Promise<AdminActionResult>,
) {
  await requireAdmin(context);
  const sink: AdminAuditEntry[] = [];
  const changes = (): AdminChange[] =>
    sink.map((entry) => ({
      action: entry.action,
      targetUserId: entry.targetUserId,
      field: entry.field ?? null,
      oldValue: entry.oldValue ?? null,
      newValue: entry.newValue ?? null,
    }));
  try {
    await context.db.transaction(async (tx) => {
      const result = await write(tx, { id: context.userId, via: "mcp", sink });
      if (!result.ok) throw new Error(result.error);
      if (dryRun) throw new DryRunRollback();
    });
    return { dryRun: false, changes: changes() };
  } catch (error) {
    if (error instanceof DryRunRollback) return { dryRun: true, changes: changes() };
    throw error;
  }
}

const actor = (context: UserContext): AdminActor => ({ id: context.userId, via: "mcp" });

export async function adminUpdateUserSettings(
  context: UserContext,
  input: { user: string; settings: Record<string, unknown>; dryRun: boolean },
) {
  await requireAdmin(context);
  const account = await resolveAccount(context.db, input.user);
  return adminWrite(context, input.dryRun, (tx, by) =>
    adminUpdateSettings(tx, by, account.id, input.settings),
  );
}

export async function adminUpdateUserProfile(
  context: UserContext,
  input: { user: string; profile: Record<string, unknown>; dryRun: boolean },
) {
  await requireAdmin(context);
  const account = await resolveAccount(context.db, input.user);
  return adminWrite(context, input.dryRun, (tx, by) =>
    adminUpdateProfile(tx, by, account.id, input.profile),
  );
}

export async function adminSetUserRole(
  context: UserContext,
  input: { user: string; role: string; dryRun: boolean },
) {
  await requireAdmin(context);
  const account = await resolveAccount(context.db, input.user);
  return adminWrite(context, input.dryRun, (tx, by) =>
    adminSetRole(tx, by, account.id, input.role),
  );
}

export async function adminSetUserSignIn(
  context: UserContext,
  input: { user: string; disabled: boolean; dryRun: boolean },
) {
  await requireAdmin(context);
  const account = await resolveAccount(context.db, input.user);
  return adminWrite(context, input.dryRun, (tx, by) =>
    adminSetSignInDisabled(tx, by, account.id, input.disabled),
  );
}

export async function adminRequestUpdate(
  context: UserContext,
  input: { user?: string; dryRun: boolean },
) {
  await requireAdmin(context);
  const account = input.user ? await resolveAccount(context.db, input.user) : null;
  return adminWrite(context, input.dryRun, (tx, by) =>
    adminRequestAppUpdate(tx, by, account?.id ?? null),
  );
}

export async function adminRequestReset(
  context: UserContext,
  input: { user: string; dryRun: boolean },
) {
  await requireAdmin(context);
  const account = await resolveAccount(context.db, input.user);
  return adminWrite(context, input.dryRun, (tx, by) => adminRequestLocalReset(tx, by, account.id));
}

/**
 * Emails the account the same password reset link Forgot password sends,
 * landing on the web app's reset page. A dry run only names who would get it.
 */
export async function adminSendPasswordReset(
  context: UserContext,
  input: { user: string; dryRun: boolean },
  send: (email: string, redirectTo: string) => Promise<{ error: unknown }> = sendResetEmail,
) {
  await requireAdmin(context);
  const account = await resolveAccount(context.db, input.user);
  const web = process.env.JIM_WEB_URL;
  if (!web) throw new Error("Password reset needs JIM_WEB_URL set on the MCP server.");
  if (input.dryRun) return { dryRun: true, email: account.email };
  const redirectTo = new URL("/auth/confirm", web);
  redirectTo.searchParams.set("next", "/reset-password");
  const { error } = await send(account.email, redirectTo.toString());
  if (error) throw new Error("Couldn't send the email. Try again later.");
  await recordPasswordReset(context.db, actor(context), account.id);
  return { dryRun: false, email: account.email };
}

async function sendResetEmail(email: string, redirectTo: string) {
  const url = process.env.SUPABASE_URL;
  const anonKey = process.env.SUPABASE_ANON_KEY;
  if (!url || !anonKey) throw new Error("SUPABASE_URL and SUPABASE_ANON_KEY are required.");
  // A one-off client: nothing about this request should be stored.
  const supabase = createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false, flowType: "implicit" },
  });
  return supabase.auth.resetPasswordForEmail(email, { redirectTo });
}
