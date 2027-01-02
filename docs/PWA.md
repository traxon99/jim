# PWA design principles

What this app has learned, mostly the hard way, about making a Next.js web app feel native as an
installed iPhone PWA. Read this before building or changing any screen, overlay, popup, input,
or anything touching the service worker. Every rule here comes from a bug that shipped. The issue
or PR number is next to each rule so you can read the full history.

`docs/ARCHITECTURE.md` §2 (platform constraints) and §6 (iPhone 16 specifics) have the original
design. This file adds what was learned since, and why.

---

## 1. The layout model (learn this first)

Most of the bugs below came from breaking this model without meaning to.

```
<html>                    overflow: hidden (installed only), overscroll-behavior: none
└─ <body>                 h-lvh, flex column, padding-top: safe-area-inset-top,
   │                      overflow: hidden (installed only)
   └─ (shell)/layout.tsx  flex-1 min-h-0 flex column
      ├─ scroll container flex-1 min-h-0 overflow-y-auto   ← THE ONLY THING THAT SCROLLS
      │  └─ TabbedShell   5 base screens kept mounted via <Activity> (4 bar tabs + Exercises under Plan), plus routed children
      ├─ SyncStatusIndicator
      └─ BottomTabBar     shrink-0, pads its own bottom safe area
```

- **The document never scrolls in the installed app.** `:root:has(body.pwa), body.pwa {
  overflow: hidden }` in `app/globals.css`. Every screen scrolls inside the shell's overflow
  container. Before this, any overflow past `<body>` let a drag starting on a non-scroller (the
  tab bar, a screen header) scroll the whole document, tab bar and all, up off the screen (#194,
  #196). `overflow` has to be set on both `<html>` and `<body>`, because body's overflow only
  reaches the viewport when html's is `visible`.
- **Body is a fixed `h-lvh`, not `min-h-*`.** `min-h-lvh` let the document grow on long pages, so
  the tab bar scrolled away instead of staying pinned (db37dbf).
- **Use `lvh`, not `dvh` or `svh`.** iOS WebKit computes `dvh` against the *small* viewport on
  first paint, even in standalone mode where no toolbar ever shows. That left the tab bar too high,
  or a gap under it, until a scroll forced a recalculation (41baf9d, 9a28952). The app only runs
  standalone (the install gate blocks everything else), so the viewport height is fixed and `lvh`
  is right from the first frame.
- **`min-h-0` all the way down the flex chain.** A flex child defaults to `min-height: auto`, so it
  won't shrink below its content. Without `min-h-0` on every flex ancestor, the inner
  `overflow-y-auto` never kicks in and the page grows instead of scrolling. Any new wrapper `div`
  between the shell and a screen needs `flex min-h-0 flex-1 flex-col` (see `tabbed-shell.tsx`).

### Checklist for a new screen

- [ ] It renders inside the shell's scroll container. It doesn't add its own `h-screen`,
      `h-dvh`, or `100vh` height.
- [ ] Any wrapper it adds keeps `min-h-0 flex-1` if it's part of the flex chain.
- [ ] Nothing in it is wider than the viewport (see §3).

---

## 2. Scrolling and touch

### Full-screen overlays must lock what's underneath

Any `fixed inset-0` overlay (Focus view, the exercise picker, anything modal and full-screen):

1. **Lock `<html>` and `<body>` overflow while it's mounted,** and restore the previous value on
   unmount. `position: fixed` doesn't stop the page behind it from scrolling. A drag that starts
   on the overlay's non-scrolling bars scrolls the page underneath (#195). See the second
   `useEffect` in `components/workout/focus-view.tsx`.
2. **Mark its fixed bars (header, footer, button rows) `touch-none`** so drags on them don't chain
   anywhere.
3. **Give the overlay `overscroll-none`** and its scrolling middle `overflow-y-auto
   overscroll-contain min-h-0 flex-1`, so scrolling hits the end without chaining to the document.
4. **Pad its own safe areas.** `fixed` skips body's `padding-top: env(safe-area-inset-top)`, so
   the overlay needs `paddingTop: env(safe-area-inset-top)` itself, or its header sits under the
   Dynamic Island (db37dbf). If it reaches the bottom edge, pad the bottom too:
   `max(12px, env(safe-area-inset-bottom))`.
5. **Pick a z-index that beats every sibling it covers** (see §4).

### The keyboard leaves the document scrolled

iOS scrolls the document, even though it's otherwise unscrollable, to lift a focused input above
the keyboard. It doesn't reliably scroll back when the keyboard closes, which leaves the tab bar
and Focus view's bottom bar stranded partway up the screen (#205, #206). `components/pwa-chrome.tsx`
fixes this globally: when nothing that raises the keyboard is focused, it resets any leftover
document scroll to `0,0`. It checks on `focusout` (one frame later, so hopping between inputs
isn't mistaken for a close), on `window` scroll, and on `visualViewport` resize.

- While the keyboard is up, the document stays lifted, and it carries the floating tab bar up
  with it over the content just above the keyboard (#729). The tab bar fades out while an input
  holds the keyboard (`useHideTabBarForKeyboard` in `lib/pwa/use-keyboard-open.ts`), as native
  iOS tab bars stay behind the keyboard. It keeps its measured height while hidden, so content
  padding doesn't jump. Any new bottom-pinned bar does the same.
- iOS also scrolls the input's own scroller while it lifts the document, and resetting the
  document doesn't undo that share, so the workout used to land a keyboard's height further down,
  on another exercise, after every set typed (#858). `useKeepScrollOnKeyboard`
  (`lib/pwa/use-keep-scroll-on-keyboard.ts`) pins the focused input to where it was tapped and
  scrolls its scroller back whenever iOS moves it, while the keyboard is up (unless holding would
  leave the input under the keyboard) and for a moment after it closes. A drag drops the pin.
  `ShellScroller` and Focus view use it; any new scroller with inputs does too (guard test).
- Don't add a per-screen fix for this. The global one covers every input.
- If you add a new kind of keyboard-raising element, make sure `KEYBOARD_TARGET_SELECTOR` in
  `lib/pwa/keyboard-scroll.ts` matches it.
- Never set `window.scrollTo` or document scroll yourself to position content. Scroll the shell's
  container or the element.

### Pull-to-refresh and rubber-banding

`overscroll-behavior: none` has to be on `:root`. On `<body>` it never reaches the viewport and
does nothing, which is how it shipped at first (579b923).

### Drag handles

Reorder handles (`routine-exercise-row.tsx`, `schedule-editor.tsx`) are `touch-none` so a drag
reorders instead of scrolling the list.

A drag that starts with a long press on something that scrolls (an exercise name in the workout,
`use-long-press.ts` → `reorder-exercises-sheet.tsx`, #658) can't rely on `touch-none`: touch-action
is fixed when the finger lands. Instead the drag adds a non-passive `touchmove` listener on `window`
that calls `preventDefault()` while it runs, and the long press gives up if the finger moves first,
so a scroll never turns into a drag.

---

## 3. Never widen the page

A narrow phone (393 CSS px) plus anything that overflows horizontally means a sideways-scrolling
page. That looks broken, and it also enlarges the scroll container's bounds vertically.

### Rows that can outgrow the screen

A flex row with a title and a set of links or buttons: the part that can grow needs **`min-w-0`**
(flex items default to `min-width: auto` and refuse to shrink) **plus `overflow-x-auto`**, so it
scrolls within itself. The History page nav pushed the whole page wider once a third link was
added (#182, #189). This bites whenever a feature adds "just one more" item to an existing row.

### Forms and native controls

Native form elements bring their own minimum widths, which `min-w-0` on a child doesn't override.
A `<fieldset>` defaults to `min-inline-size: min-content`, so a row of two inputs inside one made
the whole Edit exercise form wider than the screen (#458). `globals.css` now resets
`fieldset { min-width: 0 }` and `app/__tests__/layout-guards.test.ts` keeps it there. `<input>` and
`<select>` also have an intrinsic width (an input is about 20 characters wide by default, a select
is as wide as its longest option), so in a flex or grid row give the control **and** every
flex/grid item between it and the row `min-w-0`. Check any new form at 393px with every optional
section showing.

### Popups and dropdowns

An `absolute` popup anchored near the edge of the screen extends past the viewport and grows the
scroll container's bounds (#167, #168). The pattern now:

- **Open away from the nearest edge.** `SetKindMenu` sits at the left of the row and anchors
  `left-0`. the ⋯ `ExerciseActionsMenu` sits near the right and anchors
  `right-0`, so it opens leftward (#184, #269). `RpeInfoMenu` was cut off on the left that way
  (#410), so its menu is centered in the exercise card instead: the card `<section>` is
  `relative`, nothing between it and the menu is positioned, and the menu uses
  `left-1/2 -translate-x-1/2` with no `top`, so it stays just under its trigger (#412).
- **Cap its size to the viewport:** `max-w-[calc(100vw-2rem)]`, plus
  `max-h-[calc(100vh-2rem)] overflow-y-auto` if it can be tall.
- A `fixed`, viewport-centered overlay with a backdrop can never affect scroll bounds, so use one
  when a popup can't be anchored safely (that was the first #168 fix).
- Close on outside `pointerdown` and on `Escape`, like both existing menus do.

### Checklist for anything new that's wide or pops up

- [ ] Check it at 393px wide, with the trigger at both the left and right edges if it can move.
- [ ] Open the popup, then try to scroll sideways. The page shouldn't move.
- [ ] Row items that can grow have `min-w-0` and either truncate (`truncate`) or scroll
      (`overflow-x-auto`).
- [ ] Forms: no sideways scroll at 393px with every optional section open and long values typed
      in. Don't put `min-w-min`/`min-w-fit` on a `<fieldset>`.

---

## 4. Stacking (z-index)

Siblings with the same z-index stack in DOM order, so the one rendered later wins. The rest timer
(`sticky bottom-0 z-10`) rendered after the exercise picker (`fixed z-10`) in
`active-session.tsx` and painted over the full-screen "Add exercise" view (#227, #229).

The current scale:

| z | What |
|---|---|
| `z-10` | In-flow chrome and small popups: `RestTimerBar` (sticky), `SetKindMenu`, `RpeInfoMenu`, `ExerciseActionsMenu` |
| `z-20` | Full-screen overlays: `FocusView`, `ExercisePicker` (never shown together; the picker is portaled to `<body>`), `FloatingCard` (portaled to `<body>`) |
| `z-30` | `ExerciseDialog` (sticky note, rest timer; portaled to `<body>`), which can open over Focus view; `ReorderExercisesSheet` (portaled), opened by a long press on an exercise name, Focus view included |
| `z-40` | The reaction picker popover (`components/friends/reaction-picker.tsx`, portaled), which also opens from comments in the `z-30` comments sheet |
| `z-50` | Boot `LoadingScreen` (above everything) |

**A z-index only competes inside its stacking context, and `fixed` doesn't escape it.** The DPR
details card (`FloatingCard`, `fixed inset-0 z-20`) was rendered from inside a routine row in the
Workout tab's list, so the rows after it, their play buttons and DPR badges painted straight through
the card and its blur on iPhone (#387). Every button carries `position: relative; overflow: hidden`
for the tap ripple (§7), and the tabs live inside the shell's own scroller, so an overlay rendered
deep in a list is at the mercy of whatever its ancestors and later siblings do. The rule: **any
overlay that can be opened from inside a list row, card or other in-flow component renders through
`createPortal(..., document.body)`**, like `FloatingCard` now does. Reuse `FloatingCard` rather than
hand-rolling another `fixed inset-0` div; if you must, portal it.

A new full-screen overlay goes at `z-20` or above. Add a comment next to the class saying what it
has to beat and why, like `exercise-picker.tsx` does. Then open it over every screen it can
appear on, including during an active workout while the rest timer is running.

---

## 5. Safe areas and the bottom bar

- `viewport-fit=cover` is set, so content goes under the notch and home indicator unless padded.
- **Top:** body pads `env(safe-area-inset-top)` globally. `fixed` elements skip this and pad
  themselves (§2).
- **Bottom:** each screen pads its own bottom. The tab bar is a floating pill, so the strip under
  it is `max(10px, min(env(safe-area-inset-bottom), 22px))`: the pill sits just above the home
  indicator, as iOS's own floating tab bars do. The inset came back larger than the real
  home-indicator inset and left a big empty gap, so it's capped (63c0e5e). The strip is
  `pointer-events-none`, so taps around the pill reach the page.
- The status bar is `black-translucent`, so content under it has to be padded, not just colored.

During a workout the rest and set timers float as their own glass pill 8px above the tab pill
(`--tab-pill-height`, `components/workout/timer-bar-chrome.ts`), over the sync slot. They publish
`--floating-timer-height`, and the sync slot lifts above them by a transform, so the strip's
measured height never changes (#729).

The tab bar strip reserves a fixed-height sync slot above its pill, sized for its tallest action
(52px, including the 44px retry target and padding). Pending, offline and error states must not
change `--tab-bar-height`, move the rest timer or cover workout controls (#679).

---

## 6. Inputs and zoom

- **16px minimum font on every `input`, `select`, `textarea`.** Anything smaller makes iOS zoom
  in on focus. It's set globally in `globals.css`. Don't override it with a smaller Tailwind
  `text-*` on an input.
- `touch-action: manipulation` globally stops double-tap zoom and the 300ms tap delay. It
  *doesn't* stop pinch-zoom, so the viewport also sets `maximumScale: 1, userScalable: false`
  (3d6bb81). iOS honors this only in standalone mode.
  The rule lives in `@layer base`: outside a layer it beat Tailwind's `touch-none` utility and
  quietly disabled every one in the app (#663). Any element-wide rule added to `globals.css` goes in
  `@layer base` for the same reason.
- `inputmode="decimal"` for weights and `inputmode="numeric"` for reps. Decimal fields are
  `type="text"` and run input through `normalizeDecimalInput`: in decimal-comma regions the keypad
  shows ",", which a `type="number"` input throws away (#675).

---

## 7. Feeling native, not like a browser

These apply **only when installed** (`body.pwa`, set by `components/pwa-chrome.tsx` from
`display-mode: standalone` or `navigator.standalone`). In a browser tab (the web portal is exempt
from the install gate and runs there) the same restrictions just feel broken, so every new
"native feel" rule has to be gated on `body.pwa` or `isStandalone()` too.

- **Text selection and the long-press callout are off** (`user-select: none`,
  `-webkit-touch-callout: none`). Add `.allow-pwa-select` to anything the user might want to copy:
  errors, logged numbers, PRs, instructions.
- **The long-press context menu is suppressed** except on real links, media, text entry,
  `.allow-pwa-select`, or when text is already selected (`lib/pwa/context-menu.ts`, unit-tested).
- **An `<a>` used as a button has to carry `data-ripple`.** Next's `<Link>` is an `<a href>`, so
  without the tag it counts as a hyperlink and long-pressing it shows iOS's "Open in New Tab"
  (#72). `data-ripple` also gives it the tap ripple.
- **No tap highlight:** `-webkit-tap-highlight-color: transparent` on controls.
- **No haptics.** `navigator.vibrate` doesn't exist on iOS, and the workarounds were unreliable and
  were removed (#149). Tap feedback is the ripple (`components/ripple-effect.tsx`). It covers every
  `<button>` and `[data-ripple]` automatically, and `button:not(:disabled)` gets
  `position: relative; overflow: hidden` for it, so bear that in mind if a button needs an overflowing
  child (a badge, say).
- Respect `prefers-reduced-motion` on every animation (see the existing ones in `globals.css`).
- **Features explain themselves; no explainer copy.** Labels, icons, order and state do the
  explaining. Don't add captions, helper text, footnotes or subtitles that describe what a control
  does or why ("Liked lifts come first…", "Smart workouts use this…"). Keep text that carries data
  (a number, a date, a name) or that the user has to act on (an error, a confirmation of something
  that can't be undone). If a control needs a sentence to make sense, change the control.
- **Say each fact once, most of all during a workout.** The workout screen is the tightest space
  in the app, and every line pushes the set table down. Show a value in one form only: "Tempo
  3-1-1", not "Tempo 3-1-1 · 3 s down, 1 s pause, 1 s up". Don't repeat what the label, the column
  header or a nearby line already says, and don't spell out a unit or term a lifter already
  knows. Before adding a line to an exercise section, check whether an existing line can hold the
  value, and drop words before you add a line (#660).
- Tap targets are at least 44×44 (`min-h-11 min-w-11`), and primary workout controls go in the
  bottom third of the screen.

### Sound

Tempo cues (#846) and the rest alert's beep are the app's audio. What iOS allows:

- **Audio starts from a tap.** An `AudioContext` and speech synthesis stay silent until a user
  gesture resumes them, so `unlockTempoCueAudio` runs inside the Start set tap, never from an
  effect or timer.
- **Cues mix with music.** `navigator.audioSession.type = "ambient"` (Safari 16.4+) plays over the
  lifter's music instead of pausing it. Ambient audio follows the ring/silent switch, so on silent
  the cues are silent too. That's the trade for not interrupting music. The session type is
  page-wide, so stopping the cues restores the previous type and the rest alert is unaffected.
- **Backgrounding stops it.** iOS suspends a backgrounded page's audio. Cues stop for the rest of
  that set rather than resuming mid-rep on the wrong phase.
- **Schedule on the audio clock.** Tones go on `AudioContext.currentTime` a second ahead, not one
  `setTimeout` per beat, so the seconds don't drift when the main thread is busy.

### Transitions between screens

A screen or overlay that just appears or disappears feels like a web page reloading, not an app
(#275). Unlike the rules above, this applies in a browser tab too, so it isn't gated on `body.pwa`.
Every new page, overlay, or sheet needs a transition in and out. Reuse the classes in `globals.css`
rather than writing new keyframes:

- **Tab switches:** `.page-fade` (120ms), already applied by `components/tabbed-shell.tsx`.
- **Routes outside the tab bar and full-screen overlays** (e.g. `/workout/[id]`, focus view):
  `.route-fade` (220ms). `TabbedShell` applies it to routed pages. Also put it on content that
  replaces a "Loading…" placeholder, so the swap doesn't snap.
- **Sheets and floating cards:** `.sheet-backdrop` on the backdrop and `.sheet-panel` on the
  card. The backdrop fades while the card rises. To close, set `data-closing="true"` and unmount on the
  backdrop's own `animationend`. Under reduced motion, skip straight to unmounting, because no
  `animationend` fires (`components/workout/pre-workout-sheet.tsx`).
- For easing, timing, press feedback and the other motion rules, follow
  [`docs/ANIMATION.md`](ANIMATION.md).
- Keep transitions short (under ~250ms) and opacity/transform only. Put a `transform` animation on
  the sheet itself, never on an ancestor of a `fixed` element: a transformed ancestor becomes the
  containing block and breaks `fixed` positioning.

---

## 8. App lifecycle: suspended, not killed

An installed iOS PWA is **suspended** when it's backgrounded, not killed. Reopening it can resume
the exact same in-memory JS, React state included, indefinitely.

- **Tabs stay mounted** (`components/tabbed-shell.tsx`, `<Activity mode="hidden">`), so local
  component state survives tab switches as well as backgrounding. Anything temporary (a "starting…"
  lock, an open menu, a draft) has to be reset when its tab is hidden or it's left behind. The
  Start button stayed disabled forever after a cancelled workout for exactly this reason (#110,
  #114). Effects in hidden tabs still run, so gate any navigation or redirect on the tab being
  visible (#78).
- **A new service worker has to force a reload.** `self.clients.claim()` takes control of the page,
  but the running app keeps its old JS. `register-service-worker.tsx` reloads once on
  `controllerchange`, and only if there was a previous controller, so a first install doesn't
  reload itself (#117). Without this a deployed fix can look like it never shipped.
- **"Today" goes stale too.** A `new Date()` memoized at mount is still yesterday when the app
  resumes the next morning. Use `useToday()` (`lib/pwa/use-today.ts`) and put it in the memo's
  deps (#523).
- **Timers:** never count with `setInterval`. Store an absolute end time and recompute it on
  resume. Anything that must happen while backgrounded (the rest-timer alert) is a server-sent
  Web Push, because the page's JS isn't running then (ARCHITECTURE constraint 4, ADR-014).
- **The boot splash waits for everything** (`lib/boot/gate.ts`). On a full page load,
  `LoadingScreen` stays up until the window has loaded, fonts and images are in, every boot task has
  settled and the DOM has gone quiet; a 15s backstop lifts it if something hangs. Every IndexedDB
  query counts as a boot task automatically (`lib/boot/dexie-boot-middleware.ts`). A new loading
  state that waits on the network should render `LoadingText` or call `useBootTask(pending)`, or
  the app can be revealed with it still loading. The gate latches: later loading never brings the
  splash back. A cold open (first load of a session, `lib/boot/cold-open.ts`) plays the intro
  while it loads, but the intro never holds a ready app: the splash lifts mid-animation (#974).
- **Wake lock:** Safari releases it whenever the page is hidden, so `lib/wake-lock.ts` requests it
  again on every `visibilitychange` back to visible, and forgets the old one on its `release` event
  (#1040).
- **No Background Sync on iOS.** Sync is foreground-driven only (ARCHITECTURE constraint 1).

## 9. Service worker and releases

- `public/sw.js` is generated at build time from `public/sw.template.js` by
  `scripts/generate-sw.mjs`, and only in production. It doesn't exist in dev. Edit the template,
  not `sw.js`.
- A production deploy pushes a "Jim updated" notification with `LATEST_RELEASE_NOTE`
  (`lib/pwa/notifications.ts`) as its text, to users with What's new on. **Update that string in
  every user-facing change.** It's sent only when the note changed, and at most once a day
  unless the user turned on "Every new feature" (`shouldSendReleasePush`, the `release_pushes`
  table, one row per audience), so a stale note is never resent (#115, #668, #702).
- **Each kind of push has its own switch** (Settings → Notifications: Rest timer, Workout
  reminders, What's new; `users.push_*`, #668). The server checks the switch before it sends, so a
  new kind of push needs its own column and a check in its send path, not a ride on another's.
- **The service worker caches static assets and page HTML only.** Cache-first is limited to
  `/_next/static/`, icons, splash screens and the manifest (`isStaticAsset` in the template). Page
  HTML is kept in `jim-pages-<build>` and deleted on sign-out (#661). A launch on a tab (`/`, or a
  tab path with no query, `SHELL_PAGES`) opens on that cached shell straight away and refreshes it
  from the network behind it; every screen reads IndexedDB, so the server copy only added a round
  trip to every cold open. A refresh that lands on `/login` drops the cached tabs, so the next
  launch asks the server. Every other page is network-first, with the cache as the offline
  fallback. Never cache `/api/*` or RSC (`?_rsc=`) responses: they are per-user, and a cached
  `/api/sync/pull?since=0` served the previous account's rows to the next account signed in on the
  device (#289).
- **A notification tap routes the running app.** If Jim is already open (or suspended), the worker
  focuses it and posts `{ type: "jim-navigate", path }`; `RegisterServiceWorker` pushes that route.
  Focusing alone left the user wherever they were (#667).
- **Updates are checked on return to the foreground** (at most every 30 min,
  `checkForUpdateOnReturn`), not only on page load or a release push, so a suspended app still gets
  new builds (#671). `reloadOnUpdateWhenAway` applies them (#507).
- Every `push` has to show a notification (Safari and Chrome require it, `userVisibleOnly`). Don't
  add silent pushes. To hide one while Jim is on screen ("Rest complete"), show it and close it straight away
  (`dismissIfJimIsOpen`, #682).
- Web Push only works when the app is installed.

---

## 10. Verifying a UI change

jsdom unit tests won't catch any of the layout bugs above. For anything that touches layout,
overlays, popups, or inputs, run the real signed-in app with `pnpm dev:stack` and screenshot it
with `pnpm dev:shot <path>` (the `run-app` skill, `.claude/skills/run-app/SKILL.md`), then:

1. Run it at **393 × 852** (iPhone 16), and also at 430 wide if the layout depends on width.
2. **Standalone mode matters.** `body.pwa` and all the installed-only CSS only apply under
   `display-mode: standalone`. `dev:shot` and its `openApp` helper fake that for you; in your
   own Chromium, open it as an app window so you're testing the real path.
3. Try the things that broke before:
   - drag from the tab bar and from each fixed header or footer (the page must not move),
   - scroll to the bottom of the longest list and keep pulling,
   - open every popup near both screen edges, then try to scroll sideways,
   - focus an input, close the keyboard, and check that the tab bar is back at the bottom,
   - open each overlay during an active workout with the rest timer running,
   - switch tabs mid-action, come back, and check that no stale state is left behind.
4. **Changing the service worker, routing or auth?** Check an offline cold start: sign in, load
   the app once, deploy (or bump the build), load once more, then force-quit, switch on Airplane
   Mode and open Jim from the home screen. It must open on the Lift tab, not Safari's "not
   connected" page. The worker keeps signed-in pages in `jim-pages-<build>`, stored under the URL a
   redirect ended on, and sign-out deletes it (#661).
5. Things only a real iPhone shows: keyboard scroll behavior, the `dvh` first-paint bug, safe-area
   insets. If you can't test on a device, say so in the PR rather than implying it was verified.

Pure policy logic (`context-menu.ts`, `keyboard-scroll.ts`) lives in `lib/pwa/` as plain functions
with unit tests, and the DOM wiring stays thin in a component. Follow the same split for new PWA
behavior.

---

## Adding to this document

When you fix a PWA, layout, scrolling, or iOS-specific bug, add the lesson here in the same PR:
the rule, one line on what broke, and the issue or PR number.
