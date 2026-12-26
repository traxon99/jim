import { ArrowDown, ArrowRight, ArrowUp } from "@/components/icons/solar";
import { InstalledAppRedirect } from "@/components/site/installed-app-redirect";
import { ScreenClip } from "@/components/site/screen-clip";
import { GET_JIM_CLASS, SitePage } from "@/components/site/site-page";
import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Jim · Know what to lift next",
  description:
    "A strength training log that picks your next weight from the sets you just did. Free on iPhone and Android.",
};

const HEADING = "text-[38px] leading-[1.04] font-extrabold tracking-[-0.035em] md:text-5xl";
const LEAD = "text-lg leading-[1.45] text-zinc-500 dark:text-zinc-400";
const PANEL = "rounded-card bg-zinc-900/[0.06] dark:bg-white/[0.09]";

/** A real screen of the app, moving. */
function Phone({ clip, alt, small = false }: { clip: string; alt: string; small?: boolean }) {
  return (
    <div
      className={`shrink-0 rounded-[48px] bg-zinc-900 p-2.5 shadow-[0_30px_70px_-30px_rgb(0_0_0/0.45)] dark:bg-zinc-700 ${small ? "w-[264px] md:w-[300px]" : "w-[300px] lg:w-[340px] lg:rounded-[54px]"}`}
    >
      <ScreenClip
        clip={clip}
        alt={alt}
        className={small ? "rounded-[38px]" : "rounded-[38px] lg:rounded-[44px]"}
      />
    </div>
  );
}

function Feature({
  title,
  lead,
  flip = false,
  children,
}: {
  title: ReactNode;
  lead: string;
  flip?: boolean;
  children: ReactNode;
}) {
  return (
    <section className="grid items-center gap-7 pt-20 md:grid-cols-2 md:gap-[72px] md:pt-28">
      <div className={flip ? "md:order-2" : ""}>{children}</div>
      <div>
        <h2 className={HEADING}>{title}</h2>
        <p className={`${LEAD} mt-4 max-w-[23em]`}>{lead}</p>
      </div>
    </section>
  );
}

function PhonePanel(props: { clip: string; alt: string }) {
  return (
    <div className={`${PANEL} flex justify-center py-7 md:py-11`}>
      <Phone small {...props} />
    </div>
  );
}

const CALLS = [
  {
    word: "UP",
    Icon: ArrowUp,
    color: "text-green-700 dark:text-green-400",
    weight: "187.5 to 195 lb",
    why: "You hit your reps with some left.",
  },
  {
    word: "STAY",
    Icon: ArrowRight,
    color: "text-zinc-500 dark:text-zinc-400",
    weight: "62.5 lb again",
    why: "Not there yet. Same weight, more reps.",
  },
  {
    word: "DOWN",
    Icon: ArrowDown,
    color: "text-orange-700 dark:text-orange-300",
    weight: "115 to 105 lb",
    why: "You kept missing. Take some off.",
  },
] as const;

const BUBBLE = "max-w-[84%] rounded-[22px] px-[18px] py-3";
const MINE = `${BUBBLE} self-end bg-accent text-accent-foreground`;
const THEIRS = `${BUBBLE} self-start bg-white dark:bg-zinc-900`;

/** What a visitor to "/" sees before they have an account (lib/supabase/proxy.ts sends them here). */
export default function WelcomePage() {
  return (
    <SitePage>
      <InstalledAppRedirect />
      <section className="grid items-center gap-11 pt-6 pb-[72px] md:grid-cols-[1.15fr_0.85fr] md:gap-14 md:pt-9 md:pb-24">
        <div>
          <h1 className="text-[clamp(52px,16vw,62px)] leading-[0.96] font-extrabold tracking-[-0.045em] md:text-[72px] lg:text-[92px]">
            Know what to lift next.
          </h1>
          <p className={`${LEAD} mt-5 max-w-[23em] md:text-xl`}>
            Jim is a strength training log that picks your next weight from the sets you just did.
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-x-5 gap-y-3 font-medium">
            <Link
              href="/signup"
              data-ripple
              className={`${GET_JIM_CLASS} min-h-13 px-7 text-[17px]`}
            >
              Get Jim
            </Link>
            <span>Free on iPhone and Android</span>
          </div>
        </div>
        <div className="flex justify-center">
          <Phone
            clip="push"
            alt="Starting Push Day: the weights change with the effort you pick, Go light, Maintain or Push"
          />
        </div>
      </section>

      <ul className="surface grid divide-y divide-zinc-900/[0.09] overflow-hidden md:grid-cols-3 md:divide-x md:divide-y-0 dark:divide-white/10">
        {CALLS.map(({ word, Icon, color, weight, why }) => (
          <li key={word} className="p-6 md:p-8">
            <p
              className={`flex items-center gap-2.5 text-[44px] leading-none font-extrabold tracking-[-0.03em] lg:text-[52px] ${color}`}
            >
              {word}
              <Icon className="h-9 w-9 lg:h-10 lg:w-10" strokeWidth={2.6} aria-hidden="true" />
            </p>
            <p className="mt-4 text-[19px] font-semibold tabular-nums">{weight}</p>
            <p className="mt-1 text-zinc-500 dark:text-zinc-400">{why}</p>
          </li>
        ))}
      </ul>

      <Feature
        title="One tap per set."
        lead="The weight is filled in and the rest timer starts itself. It all works without a signal."
      >
        <PhonePanel
          clip="log"
          alt="Bench press sets are logged with one tap each and the rest timer starts"
        />
      </Feature>
      <Feature
        flip
        title={
          <>
            No plan today? <br />
            Tap Smart.
          </>
        }
        lead="Jim builds the workout from what you’ve trained lately, weights included."
      >
        <PhonePanel clip="smart" alt="Tapping Smart on the Lift tab builds a full workout" />
      </Feature>
      <Feature
        title="Every record, ready to share."
        lead="Open any workout for its sets and records, then turn it into an image."
      >
        <PhonePanel
          clip="history"
          alt="A workout opens from History, shows its records and becomes a share image"
        />
      </Feature>
      <Feature
        flip
        title="Ask Claude about your training."
        lead="Connect Claude to read your log and write your routines. It’s off until you connect it."
      >
        <div className={`${PANEL} chat-play flex flex-col gap-3 p-[18px] text-[17px] md:p-9`}>
          <p className={MINE}>How’s my bench going?</p>
          <div className={THEIRS}>
            <p>Up 2.5 lb since last Friday, for the same reps.</p>
            <dl className="mt-2 tabular-nums">
              {[
                ["Fri, Dec 18", "185 × 8"],
                ["Tue, Dec 22", "187.5 × 8"],
              ].map(([day, set]) => (
                <div
                  key={day}
                  className="flex justify-between gap-6 border-t border-zinc-900/[0.09] py-1.5 dark:border-white/10"
                >
                  <dt>{day}</dt>
                  <dd className="font-semibold">{set}</dd>
                </div>
              ))}
            </dl>
          </div>
          <p className={MINE}>Build me a leg day around squats.</p>
          <p className={THEIRS}>Done. It’s in your routines.</p>
        </div>
      </Feature>

      <section className="py-24 text-center md:pt-32 md:pb-28">
        <h2 className="text-[44px] leading-[1.04] font-extrabold tracking-[-0.035em] md:text-[64px]">
          Start with your next workout.
        </h2>
        <Link
          href="/signup"
          data-ripple
          className={`${GET_JIM_CLASS} mt-8 min-h-13 px-7 text-[17px]`}
        >
          Get Jim
        </Link>
      </section>
    </SitePage>
  );
}
