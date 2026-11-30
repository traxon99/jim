import { redirect } from "next/navigation";

/** Volume by muscle moved onto History → Insights (#893); old links land there. */
export default function VolumeRedirect() {
  redirect("/history/insights");
}
