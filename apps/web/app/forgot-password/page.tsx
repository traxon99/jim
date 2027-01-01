import { safeNextPath } from "@/lib/pwa/install-gate-exempt";
import { ForgotPasswordForm } from "./forgot-password-form";

export default async function ForgotPasswordPage(props: PageProps<"/forgot-password">) {
  // Where to land after the reset, e.g. /portal for a desktop sign-in (#444).
  const next = safeNextPath((await props.searchParams).next);

  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-6 px-6 text-center">
      <ForgotPasswordForm next={next} />
    </main>
  );
}
