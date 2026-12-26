import { safeNextPath } from "@/lib/pwa/install-gate-exempt";
import Link from "next/link";
import { SignupForm } from "./signup-form";

export default async function SignupPage(props: PageProps<"/signup">) {
  const searchParams = await props.searchParams;
  const next = safeNextPath(searchParams.next);

  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-6 px-6 text-center">
      <div>
        <h1 className="text-2xl font-semibold">Jim</h1>
        <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">Create an account.</p>
      </div>
      <SignupForm next={next} />
      <Link
        href="/privacy"
        className="text-sm text-zinc-600 underline underline-offset-4 dark:text-zinc-400"
      >
        Privacy policy
      </Link>
    </main>
  );
}
