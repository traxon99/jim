import { redirect } from "next/navigation";

/** Editing happens on the program's own page now (#1023); old links land there. */
export default async function EditProgramPage(props: PageProps<"/routines/programs/[id]/edit">) {
  const { id } = await props.params;
  redirect(`/routines/programs/${encodeURIComponent(id)}`);
}
