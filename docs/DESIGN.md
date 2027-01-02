# Design rules

Jim's look and the product rules Jackson has set for its UI. `docs/PWA.md` covers how a screen
behaves on the phone (layout, scrolling, overlays, iOS); `docs/ANIMATION.md` covers motion. This
file covers what a screen looks like and says. Read it before building or redesigning a screen,
and before writing a mockup (`.claude/skills/mockup`).

Each rule names the issue or PR it came from.

---

## 1. Direction: Apple-style, grouped, quiet

Jim follows the `apple-design` skill (`.claude/skills/apple-design`) and iOS's own apps (#787).

- **Grouped background.** Light mode's page is iOS's grouped grey `--background: #f2f2f7`; dark is
  `#0a0a0a`. Cards sit on it as solid surfaces.
- **`.surface` for cards** (`globals.css`): white in light, zinc-900 in dark, no border. Hierarchy
  comes from the card, not from outlines. A routine-tinted card adds `.tinted-card`.
- **`.press` on anything tappable that isn't a plain button row**: scales to 0.97 while held
  (`docs/ANIMATION.md` rule 4). The ripple still covers every button.
- **Shared tokens, not one-offs.** Section labels use `SECTION_LABEL` and pushed pages use
  `PageHeader` + `PAGE_BODY` (`components/page-header.tsx`); header buttons `FLOATING_BUTTON`;
  segmented controls `SEGMENTED_TRACK` + `segmentClass` (`components/routines/plan-nav.tsx`);
  settings lists `SETTINGS_GROUP` / `IconTile` (`components/profile/settings-rows.tsx`); routines
  show their colored icon with `RoutineIconTile` (`components/routines/routine-icon.tsx`).
- **Glass is for chrome only**: the floating tab pill (`.tab-bar-glass`), the reaction picker and
  the PRP popover. Content cards stay solid. See `docs/LESSONS.md` "Blur, filters and glass" for
  what breaks on iOS.
- **Colors are themed.** `bg-accent` / `text-accent-foreground`, never a fixed palette color
  (#445). The one exception is a logged set's fixed green (`--done`, #862), so "done" never looks
  like the accent "log this next" button.

## 2. Concentric corner radii

A shape tucked into a container's corner gets the container's radius minus the gap between them,
so both curves share a centre (#935). One control radius is fixed and every container follows
from its padding. Use the Tailwind tokens from `globals.css` `@theme`, never a raw `rounded-xl` or
pixel value on a card or control:

| Token | Size | Use |
|---|---|---|
| `rounded-control` | 12px | buttons, inputs, segment thumbs inside a container |
| `rounded-seg` | 16px | segmented track (control + 4px padding) |
| `rounded-row` | 22px | highlighted row 6px inside a card (card − 6) |
| `rounded-tile` | 24px | tile with 12px padding (control + 12) |
| `rounded-card` | 28px | `.surface` card with 16px padding (control + 16) |

A smaller surface with less padding sets `--surface-radius` to control + its padding. Buttons that
sit on the page itself (not inside a card) stay capsules (`rounded-full`), and badges, day circles
and avatars keep their circle or capsule.

A highlight that wraps a row of circles (History's sealed-week band, #952) is built from the
circle, not the row: as tall as a disc, on the discs' centre line, ending at the outer edge of the
first and last disc with the disc's radius, so each end disc sits concentric in its curve. Derive
it from the disc size variable (`--day-disc` in `.calendar-week`), never from row padding.

## 3. Copy

- **No explainer copy** (2026-11-15). No captions, helper lines, footnotes or subtitles that say
  what a control does or why. Text on screen is data, a label, or something the user must act on
  (an error, a confirmation of something that can't be undone). If a control needs a sentence, change
  the control. Full rule in `docs/PWA.md` §7; this also holds for mockups.
- **Say each fact once**, most of all on the workout screen (#660, `docs/PWA.md` §7).
- **PRP is the user-facing name** of the progression system ("PR Progression", #434). Copy says
  PRP; code, DB columns and the `dpr_status` MCP tool keep `dpr`, so don't rename identifiers.
  A call on screen always renders through `CallMark` (`components/dpr/call-mark.tsx`): green UP ↑,
  STAY →, orange DOWN ↓, EASE, LIGHT, RPE ?. A call leads with today's target (`dprTargetLine`),
  and boxes PRP filled keep the call's dashed outline (#712).

## 4. Screens

- **Four tabs: Lift, Plan, History, Friends** (#784). The far-left tab stays the workout tab, so
  Jim reads as a workout app first. Exercises live under Plan as a segment.
- **Plan's active program fits fully in the first view** (#787). With the segmented control and
  the active program card right under the title, all its weekday rows show without scrolling at
  393×852 and on an iPhone SE (375×667). `.program-day-row` tightens the row pitch and
  `.program-meta` drops on short screens. Anything added above the program card has to keep this
  true; re-measure with the dev stack.
- **Every listed exercise opens its detail card** (#796). A list of the user's exercises renders
  the name with `ExerciseNameButton` (`components/exercises/exercise-name-button.tsx`), which
  opens `ExerciseDetail` in place; the portal passes `portal` to link instead. Add a new list to
  `apps/web/app/__tests__/exercise-card-reach.test.ts`. Pickers, injury rule rows (tap edits the
  rule), friends' data and rows inside a session link are left out on purpose.
- **Show every exercise, not "2 + N more".** History cards list each exercise as a compact row,
  capped around eight before "N more" (#787). The start-workout sheet collapses past six to five +
  "N more" (#856).
- **Number fields stay typeable.** A `NumberStepper`'s +/− is a shortcut beside a field you can
  type in, never the only way to enter a value (#854). Decimal fields follow `docs/LESSONS.md`
  (`inputMode="decimal"`).
- **The active workout stays a set table** (Set | lb | Reps | RPE | ✓), so RPE can take half
  steps (#854). A logged row drops its input boxes and shows its values on the green `bg-done`
  wash with a solid ✓; the next set's Log is an outlined accent ring (#862).
- **Primary buttons are full-width `bg-accent`** (Start, Save), not the routine tint (#856).
- **Loading shows the screen's shape, not "Loading…"** (#944). A screen still reading its data
  shows a skeleton (`components/skeleton.tsx`): grey `SkeletonBlock`s laid out like the content,
  pulsing as one, under the real header. Content replaces it in the same space with
  `useSkeletonReveal` (rises in, 30ms stagger), so nothing jumps. Local-first tabs use
  `SkeletonScreen`, which stays invisible for 150ms so a fast load never flashes it.
- **The tab bar has one sliding lens** (#944). The highlight is a single element that moves to the
  tapped tab and stretches mid-travel; the icon it lands on fills as it arrives. Don't go back to
  each tab painting its own highlight.
- **History's calendar is always on** (#950), in a card at the top with no header toggle. Days
  are round discs shaded by volume; a week that meets the streak target (target minus sick
  days, the Profile streak rule) fills in as one accent band with its rest days inside, so rest
  never reads as a gap, and met weeks in a row fuse into one shape. The current week is a
  dashed band until it's met. Bands hug the day discs exactly (§2). Streak and this week's progress sit in the card's footer.
  A day with cardio wears a ring in its sport's color, around the filled disc when there was lifting
  too, with a Lift / Cardio legend in the footer (#1040).
- **A finished workout leads with its highlights** (#956). The History workout screen opens on a
  hero card (date with the routine tile, volume as the big number, duration, sets and PRs, then
  Share and Image), a sideways strip of the records it set, then one card per lift with a
  Set | lb | Reps | RPE table (#958): numbered set discs (W for warm-ups), a gold PR chip on PR
  rows, the RPE column only when RPE is on. Strava and Delete are grouped rows, not outlined
  buttons.
- **Cardio speaks distance and time, never pounds** (#1040). A cardio-only workout leads with its
  distance (rounds for boxing, time for the rest), then time and pace or speed, in History, on its
  page, on the finish summary and in posts. No card says "0 lb". Splits are bars, the fastest full
  one in solid sport color. `summarizeCardioWorkout` in core makes all of them.
- **Live cardio is one big clock** (#1040). Lift's Cardio tile opens a sheet with the eight sports and
  one Start. Running is full screen: clock, distance and pace, splits, then Pause and End; boxing is a
  ring with its rounds. Discard only shows while paused. Inside a workout, an empty cardio row's ✓ is a ▶, the running row is tinted in the sport's color, and
  a pill above the tab bar keeps the clock in reach. No maps: they wait for the native iOS app.
- **Garmin data says where it's from** (#966). Any card, row, image or export with Garmin's data, or
  something worked out from it like Readiness, has "Garmin [device model]" (`garminSource`) right by
  its title: Garmin's brand rules require it. No Garmin logo. Health data stays out of posts,
  friends' screens and Strava.
- **Outside services live on Settings → Connections** (#966), one row each with its own page, not in
  Account.
- **Co-op stays out of the lifter's way** (#976). Friends lifting with you are tiny avatars riding
  the workout's progress bar, plus one line per lift under "Last" with what they did; everything
  else (each person, set-by-set compare, cheers, the link) waits in the crew sheet those open. A
  friend's PR or cheer is a short capsule at the top, never a modal. The invite is the round
  button beside Start on the start sheet; joining by code is "Join a friend" on the Lift header,
  because an installed iPhone app can't be opened from a link, so the lobby shows the code, not
  the URL. Co-op is in both Simple and Advanced: nothing shows until you invite or join.
- **Your Profile leads with you, actions in the top bar** (#978). Add friend, Share profile, Edit
  profile and Settings are icon buttons in the top bar, not a button row. Below: the avatar
  centered with the name, this week as seven day discs (History's disc language, trained filled,
  today ringed), and Workouts · Streak · Friends in one card. The tabs are a labelled segmented
  control. Posts are one card each; before the first post, the last workout waits as a dashed
  card with a "Share with friends" pill (friends' avatars, round send button) inside it, so an
  unposted workout never looks like a posted one; that pill is a capsule inside a card, an
  exception to §2 Jackson picked. Body is one grouped list, a row per section with a Log / Add
  pill on it when empty, never a "No … yet" line.
- **A program is edited where it's viewed** (#1023). Its page saves as you go: the name is the title,
  typed in place, then the status card, the schedule, Weeks and grouped settings, with Delete program as the
  last row. New program is the same page over a draft, with one Create program button and no second
  step. Days use Plan's row look; tapping one opens a bottom sheet with the routine, Rest, New routine
  and dropdown rows. A choice whose list can grow (warm-ups) is a dropdown row, never chips.
- **An exercise card opens on your numbers** (#1032). The title is the short name (`exerciseHeading`:
  "Bench Press" over "Barbell · Medium grip · Chest"), then Progress | History | How-to on the grouped
  grey. Progress leads with the e1RM card (gain chip, predicted as a dashed line on the same chart,
  Best set · Workouts · Last volume), then Last time's sets as tiles and Friends. History is one row
  per workout, never one per set. Muscles, demo video, Preference and steps wait in How-to, which is
  where a lift with no sets opens.
- **Advanced features hide in Simple mode.** A new setting or power-user feature gets a
  Simple-mode decision, Advanced (off) by default, with its switch on Settings → Advanced
  (#465, #641). Optional modes such as partner mode default off (#891).
- **The workout photo editor is black in both themes** (#946), like the iOS camera and photo
  editor, so the picture is judged against neutral black. It's the one full-screen view that
  doesn't follow the theme; anything shared is drawn in fixed white ink, never themed colors.

- **Graph lines are smooth curves, never straight segments** (#1034). Draw every line graph, band
  and sparkline with `smoothPath` / `smoothBand` (`apps/web/lib/charts/smooth-path.ts`), a
  monotone curve that passes through each point and never overshoots, so a peak on the curve is a
  value that was really logged. Step lines that mean something (the pace tracker's logged sets)
  stay steps.

## 5. Icons

- **An icon replaces a word when the icon says it alone** (#1026). Sheets, cards and dialogs close
  with `CloseButton` (`components/icon-button.tsx`), a soft ✕ disc in the header, never a Cancel,
  Close or Done word button; a full-screen editor or sheet finishes with `DoneButton`, the round
  accent ✓. Timers use round play / stop / skip-next / ✕ / trash buttons, and edit, duplicate and
  delete in a header are pencil, copy and trash. Words stay where the icon would be a guess
  (Switch, Finish, Join, Post, Save) and in confirm pairs. Every icon-only button has an
  `aria-label`.

Every icon is Solar (CC BY 4.0, credit line in Settings), inlined in
`apps/web/components/icons/solar.tsx` so icons work offline (#788, #800). Exports keep the Lucide
names they replaced; `lucide-react` is gone, so don't add it back or fetch icons at runtime
(`@iconify/react` breaks offline). The tab bar uses `TabIcon` (`components/tab-icon.tsx`): linear
when idle, bold duotone when active. A new icon is a new `solar(...)` export generated from
`@iconify-json/solar` in the same shape as the others, not a hand-drawn path.

## 6. Adding to this document

When Jackson sets a design rule (in a chat, a mockup review or an issue), add it here in the same
PR that ships it: the rule, why, and the issue or PR number. A rule that is a fixed source pattern
also gets a guard test in `apps/web/app/__tests__/`.
