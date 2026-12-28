"use client";

import { FloatingCard } from "@/components/floating-card";
import { coopCodeFromText } from "@/lib/coop/link";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";

/**
 * Join a friend's live workout by its code or link (issue #976). An
 * installed iPhone app can't be opened from a link, so this is how a co-op
 * link someone sent reaches Jim.
 */
export function JoinCoopCard({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const headingId = useId();
  const [text, setText] = useState("");
  const [invalid, setInvalid] = useState(false);

  return (
    <FloatingCard labelledBy={headingId} onClose={onClose}>
      {(close) => (
        <form
          className="flex flex-col gap-3 p-4"
          onSubmit={(event) => {
            event.preventDefault();
            const code = coopCodeFromText(text);
            if (!code) {
              setInvalid(true);
              return;
            }
            onClose();
            router.push(`/coop/${code}`);
          }}
        >
          <h2 id={headingId} className="text-lg font-semibold">
            Lift together
          </h2>
          <input
            type="text"
            autoComplete="off"
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
            value={text}
            onChange={(event) => {
              setText(event.target.value);
              setInvalid(false);
            }}
            placeholder="Code or link"
            aria-invalid={invalid}
            aria-label="Code or link"
            className="min-h-11 w-full min-w-0 rounded-control bg-zinc-100 px-3 text-base tracking-wide dark:bg-zinc-800"
          />
          {invalid && (
            <p role="alert" className="text-sm text-red-600 dark:text-red-500">
              That isn't a Jim code.
            </p>
          )}
          <div className="flex gap-2">
            <button
              type="button"
              onClick={close}
              className="press min-h-11 flex-1 rounded-full bg-zinc-900/[0.06] px-4 text-base font-medium dark:bg-white/[0.1]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={text.trim() === ""}
              className="press min-h-11 flex-1 rounded-full bg-accent px-4 text-base font-semibold text-accent-foreground disabled:opacity-50"
            >
              Join
            </button>
          </div>
        </form>
      )}
    </FloatingCard>
  );
}
