import { PAGE_BODY, PageHeader } from "@/components/page-header";
import { SETTINGS_BACK } from "@/lib/settings/menu";
import type { ReactNode } from "react";

/** The shell every Settings sub screen shares (issue #650): header with Back to Settings. */
export function SettingsSubPage({
  title,
  back = SETTINGS_BACK,
  children,
}: {
  title: string;
  /** A page one level deeper goes back to its own parent (issue #966). */
  back?: { href: string; label: string };
  children: ReactNode;
}) {
  return (
    <main className="flex flex-1 flex-col">
      <PageHeader title={title} back={back} />
      <div className={`items-center ${PAGE_BODY}`}>{children}</div>
    </main>
  );
}
