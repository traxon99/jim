import { GarminActivityDetail } from "@/components/garmin/garmin-activity-detail";
import { createClient } from "@/lib/supabase/server";

/** History → a Garmin activity (issue #966). */
export default async function GarminActivityPage(props: PageProps<"/history/garmin/[id]">) {
  const { id } = await props.params;
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const userId = data?.claims.sub;

  if (!userId) return null;

  return <GarminActivityDetail id={id} userId={userId} />;
}
