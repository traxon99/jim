import type { DbOrTx } from "@jim/db";
import { sql } from "drizzle-orm";
import { type CoopView, parseCoopView } from "./types";

/** The group behind a code, as the signed-in user may see it, or null. */
export async function loadCoop(tx: DbOrTx, code: string): Promise<CoopView | null> {
  const rows = await tx.execute<{ coop: unknown }>(sql`SELECT get_coop(${code}) AS coop`);
  return parseCoopView(rows[0]?.coop ?? null);
}
