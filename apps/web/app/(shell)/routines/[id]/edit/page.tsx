import { redirect } from "next/navigation";

/** Routines edit in one place, the routine's own editor (#893); old links land there. */
export default async function EditRoutineRedirect(props: PageProps<"/routines/[id]/edit">) {
  const { id } = await props.params;
  redirect(`/routines/${encodeURIComponent(id)}?edit=1`);
}
