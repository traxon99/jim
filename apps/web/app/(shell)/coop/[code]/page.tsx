import { CoopJoin } from "@/components/coop/coop-join";
import { createClient } from "@/lib/supabase/server";
import { normalizeCoopCode } from "@jim/core";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Lift together · Jim",
  robots: { index: false, follow: false },
};

/** A co-op link (issue #976): join a friend's live workout. */
export default async function CoopPage(props: PageProps<"/coop/[code]">) {
  const { code: raw } = await props.params;
  const code = normalizeCoopCode(raw) ?? raw.toUpperCase();
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  return <CoopJoin code={code} userId={data?.claims.sub ?? null} />;
}
