import { redirect } from "next/navigation";

/** PRs moved into Profile → Records (#893); old links land there. */
export default function PrsRedirect() {
  redirect("/profile?tab=records");
}
