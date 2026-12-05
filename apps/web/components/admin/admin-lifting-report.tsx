import { defaultLiftingReportRange } from "@jim/core";

const CARD = "min-w-0 rounded-xl border border-zinc-200 p-4 dark:border-zinc-800";
const INPUT =
  "h-9 min-w-0 rounded-lg border border-zinc-200 bg-transparent px-2 text-base md:text-sm dark:border-zinc-800";
const BUTTON =
  "inline-flex h-9 items-center rounded-lg bg-zinc-900 px-3 text-sm font-medium text-white dark:bg-zinc-100 dark:text-zinc-900";

/**
 * Lifting report (issue #934): a date range and a plain GET form, so the
 * browser downloads the PDF itself with no client script. The range starts
 * on the last 90 days in the user's zone.
 */
export function AdminLiftingReport({
  userId,
  timeZone,
}: {
  userId: string;
  timeZone: string | null;
}) {
  const range = defaultLiftingReportRange(new Date(), timeZone ?? undefined);
  return (
    <section className={CARD} aria-label="Lifting report">
      <h2 className="mb-3 text-sm font-semibold">Lifting report</h2>
      <form
        action={`/admin/users/${userId}/report`}
        method="get"
        className="flex flex-wrap items-end gap-3 text-sm"
      >
        <label className="flex flex-col gap-1">
          <span className="text-xs text-zinc-500">From</span>
          <input type="date" name="from" defaultValue={range.from} required className={INPUT} />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs text-zinc-500">To</span>
          <input type="date" name="to" defaultValue={range.to} required className={INPUT} />
        </label>
        <button type="submit" className={BUTTON}>
          Download PDF
        </button>
      </form>
    </section>
  );
}
