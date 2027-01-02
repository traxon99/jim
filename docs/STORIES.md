# v1 Stories — Jim

Scope: **logging core, done well.** Everything else is in the Backlog at the bottom — deferred,
not discarded.

Stories are sequenced so each one leaves the app in a working, usable state. Dependencies are
listed where they are real; where they are not, stories can be reordered freely.

| # | Story | Depends on |
|---|---|---|
| S0 | Monorepo scaffold | — |
| S1 | Schema, migrations, RLS, catalog seed | S0 |
| S2 | Auth + installable PWA shell | S0, S1 |
| S3 | Local-first store + sync engine | S1, S2 |
| S4 | Exercise catalog | S3 |
| S5 | Routines | S4 |
| S6 | **Active session logging** | S4, S5 |
| S7 | History & analytics | S6 |
| S8 | MCP server | S1, S6 |
| S9 | Programs & up-next suggestion | S5, S6 |

S6 is the story the project exists for. S0–S5 are the scaffolding it stands on, and S3 is where
the risk lives.

---

## S0 — Monorepo scaffold

Stand up the workspace so every later story has a place to land.

- pnpm workspace: `apps/web`, `apps/mcp`, `packages/core`, `packages/db`
- TypeScript strict across all packages
- Biome for lint and format; Vitest configured for `packages/core`
- Next.js 16 App Router app booting with the App Router layout in place
- Vercel project linked, preview deployments on push

**Acceptance criteria**
- [ ] `pnpm dev` serves a page at localhost
- [ ] `pnpm test` runs and passes (even with zero tests)
- [ ] `pnpm lint` and `pnpm typecheck` pass clean
- [ ] A push produces a working Vercel preview URL
- [ ] `packages/core` is importable from both `apps/web` and `apps/mcp`

---

## S1 — Schema, migrations, RLS, catalog seed

Every table from `ARCHITECTURE.md` §4, with tenancy enforced from the first migration.

- Drizzle schema for all tables; `user_id` on every user-owned table
- RLS policies (`user_id = auth.uid()`) on every user table — **not** application-layer filtering
- `sets` constrained against `UPDATE` at the database level, enforcing ADR-003 rather than trusting callers
- Seed script pulling free-exercise-db, normalising muscle names to a controlled vocabulary and assigning `tracking_type` per exercise
- Seeded rows are global (`owner_id IS NULL`); the script is idempotent and rerunnable

**Acceptance criteria**
- [ ] A fresh database migrates and seeds roughly 800 exercises
- [ ] Rerunning the seed produces no duplicates and clobbers no user-owned rows
- [ ] Authenticated as user A, a query for user B's sessions returns zero rows — verified against RLS, with no application-layer filter present
- [ ] An `UPDATE` against `sets` is rejected by the database
- [ ] Every exercise has a non-null `tracking_type` and at least one primary muscle

---

## S2 — Auth + installable PWA shell

The app becomes something you can put on a phone.

- Supabase email/password auth; session persisted across cold starts
- Web app manifest, full icon set, `apple-touch-icon`, splash screens
- Service worker precaching the app shell
- Safe-area layout (`viewport-fit=cover`, `env(safe-area-inset-*)`), bottom tab bar clearing the home indicator
- Install gate when `display-mode` is not `standalone` (ADR-010)
- Global iOS hygiene: 16px minimum input font, `touch-action: manipulation`, `overscroll-behavior: none`

**Acceptance criteria**
- [ ] Installs to the iPhone 16 home screen from Safari and launches standalone with no browser chrome
- [ ] The shell loads cold in airplane mode
- [ ] Email/password sign-in completes and survives an app restart
- [ ] No content is obscured by the Dynamic Island or the home indicator
- [ ] Focusing a weight input does not zoom the viewport
- [ ] Opened in a browser tab rather than installed, the install gate appears

---

## S3 — Local-first store + sync engine

The riskiest story. Budget accordingly, and treat its tests as part of the deliverable.

- Dexie schema mirroring Postgres, plus `outbox` and `syncMeta` tables
- Mutations write entity and outbox entry in one transaction — never one without the other
- `POST /api/sync/push` with a `sync_mutations` idempotency ledger
- `GET /api/sync/pull?since=<server_seq>` returning changed rows and tombstones
- Foreground-driven triggers only: boot, `visibilitychange → visible`, `online`, 60s interval, session finalize (ADR-002)
- Supersede-chain and tombstone resolution as shared helpers in `packages/core`
- Persistent sync status indicator: `synced` / `pending N` / `error`, with a manual retry

**Acceptance criteria**
- [ ] A workout logged fully in airplane mode appears in Postgres after reconnecting
- [ ] Replaying an identical outbox batch twice produces no duplicate rows
- [ ] The same routine edited on two clients converges to the later `updated_at`
- [ ] Force-quitting mid-session and relaunching resumes the session with every set intact
- [ ] A failed push leaves mutations in the outbox and surfaces `error` in the indicator
- [ ] The indicator shows a non-zero pending count while offline, reaching `synced` after reconnect
- [ ] No sync path depends on a `sync` event

---

## S4 — Exercise catalog

- Search across name and aliases, fuzzy, ranked
- Filter by muscle group and equipment
- Detail view: instructions, images, muscles worked, your history with the movement
- Create and edit custom exercises
- Editing a global seed row clones it copy-on-write into a user-owned row (ADR-008)
- Archive rather than delete, so historical sets keep their referent

**Acceptance criteria**
- [ ] Searching "bench" ranks barbell bench press first
- [ ] An alias search ("OHP") finds the overhead press
- [ ] Searching a machine's make or model ("Hammer Strength") finds the exercise, and its name shows the machine ("Lat Pulldown (Hammer Strength Iso-Lateral)") in workouts, routines and history (#460)
- [ ] A custom exercise survives a full sync round-trip
- [ ] Editing a seed exercise leaves the global row untouched and creates a user-owned clone
- [ ] Archiving an exercise used in past sessions leaves that history intact and readable
- [ ] Search returns results with no network

---

## S5 — Routines

- Create, edit, duplicate and delete routines
- Add, remove and reorder exercises via drag
- Per-exercise targets: sets, rep range, rest seconds, notes
- Folders for grouping programs
- Fully functional offline

**Acceptance criteria**
- [ ] A routine can be built end to end in airplane mode and syncs on reconnect
- [ ] Reordering persists across an app restart
- [ ] Duplicating a routine copies its exercises and targets without aliasing the original
- [ ] Deleting a routine leaves sessions previously started from it intact

---

## S6 — Active session logging

**The story that matters.** Everything before it is scaffolding; everything after builds on it.

- Start a session empty or from a routine
- Per-exercise set rows: weight and reps, keyboard-optimised (`inputmode`, no zoom)
- **Previous-session values shown inline** on each row as the number to beat
- One-tap "repeat previous set"
- Set kinds: warmup, working, drop, failure
- Rest timer auto-starting on set completion — timestamp-derived (ADR/constraint 4), audio alert via an `AudioContext` primed on first gesture, no reliance on `navigator.vibrate`, plus a server-scheduled Web Push at the rest's end (ADR-014) so it reaches you even with Jim backgrounded
- Plate-math breakdown from the user's configured bar and available plates
- Live PR detection with inline celebration
- Session and per-exercise notes
- Rearrange exercises mid-workout: press and hold an exercise name to collapse the workout to a list of names and drag one to a new spot (#658)
- Screen Wake Lock held for the session's duration
- Finalize: summary of volume, duration and PRs

**Acceptance criteria**
- [ ] A full 5×5 is logged one-handed, offline, in under 90 seconds
- [ ] Every primary control sits within thumb reach in the bottom third at 393 × 852
- [ ] The screen does not sleep at any point during an active session
- [ ] Backgrounding the app for 3 minutes mid-rest and returning shows the correct remaining time
- [ ] Previous-session weight and reps appear on every set row where history exists
- [ ] A new PR is detected and surfaced within the session, not after it
- [ ] Plate math for 225 lb on a 45 lb bar reads 2×45, 2×25, 2×10 per side
- [ ] Editing a completed set writes a superseding row, leaving the original in the database
- [ ] Force-quitting mid-set loses at most the set currently being typed

---

## S7 — History & analytics

- Calendar view of training history: browse by month, tap a day to see its sessions
- Session detail: every exercise, every set, PRs achieved
- Per-exercise history with an estimated-1RM-over-time chart, plus a predicted 1RM from the lift's whole history beside the daily estimate (#713)
- PR list across all movements
- Weekly volume by muscle group

**Acceptance criteria**
- [ ] Every view and chart renders from IndexedDB with no network
- [ ] The estimated-1RM chart matches `packages/core` computed by hand for a known set of data
- [ ] Volume-by-muscle attributes secondary muscles at a documented, consistent weighting
- [ ] Charts are legible at 393px wide and readable in both light and dark mode
- [ ] Empty states are handled for a user with no history

---

## S8 — MCP server

- Streamable HTTP transport, OAuth 2.1 via the SDK's `authProvider`
- Personal access tokens (Settings → Advanced → Connect Claude) for clients without OAuth, hashed at rest (#246); read only or read and write, and a read only token gets "This token is read-only." from every write tool (#736)
- `/v1` read API for Jackson OS (ADR-022, #734): versioned JSON over a personal access token, read only, documented in `docs/API.md`; `/v1/status` (#737), `/v1/weeks` and `/v1/streak` (#738), `/v1/workouts` (#739), `/v1/prs` and `/v1/lifts` (#740), `/v1/body-measurements` (#741), `/v1/plan` and `/v1/dpr` (#742)
- User-scoped token under RLS — **no service-role key** (ADR-006)
- Read tools: `list_workouts`, `get_workout` (both with the workout's gym, #454; `get_workout` also returns a training partner's sets, #891, each exercise's stored PRP suggestion, #906, and each set's 30/60/90 day PR, #1038; `get_sets` carries the same on every set), `exercise_history` (both carry set times from the working set timer, #634, and a GPS-tracked run's splits, #1040) with its predicted 1RM (#713), `get_prs`, `volume_report`, `weekly_summary` (#409), `search_exercises`, `list_routines`, `get_routine` (#370), `get_body_measurements` (#249, with bodyweight's likely range #825), `list_warmup_templates`, `list_programs`, `list_scheduled_workouts`, `get_settings` (#435), `list_gyms` (#451, with map coordinates #462), `list_gym_cards` (#878, never the code), `search_places` (#462), `list_injuries` (#627, with each injury's exercise rules, #724), `list_friend_activity` and `list_comments` (#749), `list_sick_days` (#779), `list_exercise_preferences` (#795; `search_exercises` also carries each exercise's preference), `list_one_off_workouts` (#798), `get_strava_status` (#836), `get_garmin_status`, `get_readiness`, `list_garmin_activities` and `get_workout_heart_rate` (#966, all but the status need "Share Garmin data with Claude" on in the app), and for training-insight reports (#860, in the user's local days, e1RM formulas stated in each result) `get_sets` (a flat, paged set table), `repeated_target_trends` (RPE across sessions at the same weight and reps, plain and RPE-adjusted e1RM), `progress_decomposition` (weight, reps and effort parts of an e1RM change), `training_context` (sick days, injuries, gym changes and layoffs on one timeline) and `data_quality_flags` (rapid sets, untagged strength lifts, stale predicted 1RMs)
- Write tools: `create_routine`, `update_routine` (both take a per-exercise `tempo`, which `get_routine` returns, #845), `schedule_workout`, `log_past_workout` (optional gym, #454), `upsert_exercise` (machine details and gym, #450), `merge_exercises`, plus (#435) `create_warmup`, `delete_routine`, `create_program`, `update_program`, `delete_program`, `cancel_scheduled_workout`, `delete_workout`, `log_body_measurement`, `delete_body_measurement`, `set_tempo` (every lift's tempo in a routine or a whole program, #850; `apply_suggested` gives each lift with no tempo its PRP tier's, #916), `update_settings` (Simple or Advanced mode, #464; per-feature Advanced switches, #640; the working set timer, #634; idle-workout auto-end, #648; the default set count, #992; injury switches for PRP and workout suggestions, #731; tempo, #845; tempo cues and their voice or sounds style, #846; the spoken rep count, #867; partner mode, #891; Tomorrow's workout reminders, their time and PRP targets, #1036), plus (#451) `create_gym`, `update_gym` (both can pin the address to a real place, #462), `delete_gym`, `delete_gym_card` (#878, previews by default), plus (#627) `report_injury`, `log_pain`, `heal_injury`, `delete_injury`, and (#724) `set_injury_exercise_rule`, `clear_injury_exercise_rule` (previews by default), and (#749) `add_comment`, `react_to_comment`, `delete_comment` (deletes preview by default), and (#748) `react_to_workout` (workout or record/achievement post; includes grind), and (#779) `mark_sick_day` (a day or a range), `unmark_sick_day` (previews by default), and (#795) `set_exercise_preference` (like, dislike or none; `merge_exercises` carries it to the kept exercise), and (#798) `create_one_off_workout` (a temporary workout that lives 24h, for one day, or until done; kept out of routine lists, programs and the schedule) and `save_one_off_as_routine`, and (#836) `set_strava_auto_post` and `post_workout_to_strava` (previews by default; Strava is connected in the app, and `log_past_workout` posts a workout like any finished one), and (#966) `update_garmin_settings` (can stop sharing with Claude, never start it), `set_garmin_activity_workout` and `remove_garmin_activity` (previews by default; Garmin is connected and disconnected in the app), and (#882) `edit_workout` (everything the phone's Edit workout changes: details, date, gym, effort, bodyweight, pain, sets and exercises; previews by default and lists PRs gained and lost), and (#852) `set_weight_step` (correct a cable or machine's learned pins at a gym, or `auto` to clear it; `dpr_status` shows the step each call uses and where it came from as `nextCall.weightStep`), and (#887) `set_prp_focus` (add or remove the running PRP block's focused lifts, any weighted lift and any number of them, or every program lift with a recorded weight via `add_program_lifts`, #889; new lifts get a baseline and goal as of now), and (#907) `set_prp_goal` (a program's PRP goal: strength, size or both) and `set_prp_tier` (a lift's tier override, or `auto` to clear it); `dpr_status` and `list_programs` show the goal, and `dpr_status` each lift's tier and (#910) this week's rotation: pushed or held, why, and its credit (#911: a held lift's `nextCall` STAYs at the same weight with a rep target inside the range, `held: true`; the rotation lists pins and this week's skips), and (#911) `set_prp_rotation` (pin or unpin a lift, skip or unskip it this week, or set the pushed count or `auto`; previews with `dry_run`) and (#908) the progression profile its call was made on, plus (#916) the tempo its PRP history is keyed on (`nextCall.tempo`, and per decision), plus (#909) PRP's personal e1RM estimate for the lift with its 80% band and whether it is unsure (`nextCall.e1rm`, `e1rmBand`, `uncertain`), plus (#912) the calibration set PRP asks for when it is unsure (`nextCall.calibration`: weight, rep range, RPE to stop at, rep-out or not, and why), which `log_past_workout` and `edit_workout` log with `calibration: true` on a set (`get_workout` and `exercise_history` return the flag), plus (#913) each lift's stall and fatigue signal (`stall`: stalled or fatigued, why, the observed vs expected weekly e1RM rate, reps lost at a fixed load) and the lifter's `fatigue` flag, plus (#915) the block's deload weeks (`deload`: this week's and why, scheduled, fatigue or the block's own, the next scheduled one, and past ones; a deload week keeps the load and cuts sets about 40%, `nextCall.deloadWeek`), plus (#914) the plateau ladder per lift (`plateau`: the rung running now, the return from one, and the next rung suggested for a stall or why there is none) and `apply_prp_plateau_step` (accept PRP's suggested rung or a chosen one: rep range, close variant, paused tempo or +1 set, for 3–6 weeks; not now; or end; previews with `dry_run`), and (#917) `start_prp_phase` (start PRP on named lifts or the active program's, as a rolling phase with no planned end, deload weeks every 4–6 trained weeks or on fatigue and goals forecast from the e1RM estimate, or a fixed 6/8/12-week block with `weeks`; turns PRP on), `end_prp_phase` (finish the running phase or block now or after a deload week, with its recap; previews by default), `renew_prp_phase` (end it and start the next phase on the same lifts from their final e1RMs; previews by default) and `set_prp_volume_mode` (mesocycle mode on or off); `dpr_status` shows a phase as `rolling` with its week, `forecastAt` and each lift's forecast goal (`goalIsForecast`)
- Not exposed on purpose: progress photos (#835). They are private to the owner, so no MCP tool or `/v1` endpoint reads them (a guard test, `apps/web/app/__tests__/photo-privacy.test.ts`, keeps it that way)
- Admin tools (#811), listed only when the account is an admin and role-checked on every call, never on `/v1`. They mirror `/admin` over the shared `@jim/db/admin` logic. Reads: `admin_overview`, `admin_failures` (a group with `fingerprint`), `admin_performance`, `admin_feedback`, `admin_health`, `admin_list_users`, `admin_get_user`, `admin_lifting_report` (#934: one account's lifting report over a range, the same numbers as the PDF on its /admin page, with a link to that PDF; each call audited), `admin_audit_log`. Writes, audited with `via: "mcp"` and answering with the audit rows they wrote: `admin_update_user_settings`, `admin_update_user_profile`, `admin_set_role`; and, previewing by default, `admin_set_sign_in`, `admin_send_password_reset`, `admin_request_app_update` (one account or everyone) and `admin_request_local_reset`
- Parity rule (#435): if a user can do it in the app, it likely belongs in the MCP
- Every write tool accepts `dry_run` to preview without writing; `merge_exercises`, every delete tool and `cancel_scheduled_workout` preview by default (#245, #539)
- All computation via `packages/core`, so MCP numbers and phone numbers cannot drift
- Deployed and reachable

**Acceptance criteria**
- [ ] Claude Code connects to the deployed server and lists every tool
- [ ] It correctly answers "how has my bench press estimated 1RM moved over the last 8 weeks?"
- [ ] A routine created via `create_routine` appears on the phone after the next pull
- [ ] A second user's token reading the first user's sessions returns nothing, blocked by RLS
- [ ] Estimated 1RM reported over MCP matches the phone's figure exactly for the same lift
- [ ] No tool can mutate an in-progress session (ADR-007)
- [ ] `merge_exercises` repoints historical sets without orphaning any

---

## S9 — Programs & up-next suggestion

- A program is an ordered set of routines, run as a **sequence** (rotate; next = the one after the
  last completed) or a **weekly schedule** (each routine pinned to a weekday)
- At most one program is active; the app launches onto the Lift tab (Workout before #783), which leads with the
  active program's suggested workout and a one-tap Start
- Suggestion logic lives in `packages/core` (`suggestNextWorkout`) so any future MCP surface
  agrees with the phone
- `programs` / `program_routines` sync like routines (LWW, tombstones)

**Acceptance criteria**
- [ ] Finishing the suggested routine in a sequence advances the card to the next one, wrapping
- [ ] A weekly program shows today's routine, then "Done for today · Next: <day>" once finished
- [ ] A program built offline syncs on reconnect
- [ ] Deleting a routine drops it from any program without breaking the suggestion

---

## Backlog

Deferred from v1. Roughly grouped by what would most improve the app once the core is in daily use.

**Logging depth** — supersets as a first-class UI · RPE/RIR capture · automatic warmup-set
generation · 1RM test tracking · exercise notes and form cues

**Data** — nothing open: the Apple Health bodyweight importer (ADR-009) shipped in #247, and body
measurements beyond bodyweight in #249

**Programming** — program templates (5/3/1, GZCLP) · progression rules that auto-advance loads ·
deload detection

**Platform** — multi-device live session handoff (ADR-007) · friend sharing and routine exchange,
for which the RLS groundwork already exists (ADR-005)
