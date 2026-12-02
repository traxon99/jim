# Jim

A local-first strength training log with PRP, its progression engine. This glossary fixes the words
the app, the docs and the MCP use for training concepts.

## PRP

**Miss**:
A session whose top sets fall short of the bottom of the rep range on full rest. Misses in a row
hold the weight, then deload it. A high RPE alone is not a miss.
_Avoid_: Failed session, fail

**Set to failure**:
A set the lifter could not get another rep on: marked as a failure set, or logged at RPE 10. PRP
tracks it like a working set and reads it as where the lifter's limit is; it is never a miss.
_Avoid_: Failed set, miss

**PRP suggestion**:
What PRP suggested for a lift when its set rows were prefilled (issue #906): call, weight, target
reps, RPE cap, rep range, preset and engine version, kept once on the workout's exercise
(`dpr_suggestion`). It is a log to measure PRP against what was lifted (`pnpm --filter @jim/core
backtest <export.json>`), never an input: calls stay derived from set history (ADR-016).
_Avoid_: PRP call history, saved call

**PRP goal**:
What a program's PRP trains for (issue #907): Strength, Size or Both (the default), stored on the
program (`dpr_goal`). Visible in Simple mode. It picks which progression profile each tier runs.
_Avoid_: Program focus, PRP mode

**Lift tier**:
How central a lift is to a program: main (barbell squat, bench, deadlift, overhead press and close
barbell variants), secondary (other compounds) or accessory (isolation). Inferred from equipment,
mechanic and name by `liftTier`; the user can override it per lift in Advanced
(`users.dpr_tier_overrides`).
_Avoid_: Lift class, lift level

**Progression profile**:
The rules a lift's PRP calls follow, from its tier and the program's goal (issue #908, `dprProfile`):
strength (main lifts on Strength or Both: one top set judged alone against the middle of 3–6 at
RPE 8, one step up, back-offs 10% lighter), size (main lifts on Size: double progression on 6–10),
secondary (double progression on 8–12 at RPE 8.5) and accessory (reps first on 10–20 at RPE 9, one
step up only at the top of the range). The routine's rep range still wins; the preset shifts the
cap. Derived on every read, never stored.
_Avoid_: PRP mode, progression scheme

**Pushed lift / held lift**:
PRP's weekly rotation (issue #910, `computeRotation`): each week a few lifts are pushed (may go UP)
and the rest are held. About one pushed lift per major muscle group, about a third of the lifts, or
a manual count; one per muscle group and movement pattern; the lift that has waited longest by
credit (main 2, secondary 1.5, accessory 1, Liked +0.5 a week) goes first. Novices push every lift,
intermediates re-pick weekly, advanced lifters every two weeks. Pins and one-week skips are stored in
`users.dpr_rotation`; the rotation is replayed from the block's start on every read, never stored.
_Avoid_: Focus lift (that's the block's list), active lift

**e1RM estimate**:
PRP's own estimate of a lift's one-rep max (issue #909, `runE1rmFilter`): a filter over the whole
history that reports the estimate, an 80% band and whether PRP is unsure. It learns the lifter's RPE
bias, and calibration sets weigh most. Derived on every read, never stored.
_Avoid_: PRP 1RM, predicted 1RM (that is the plain Epley figure on History)

**Calibration set**:
A top set PRP asks for when it is unsure of a lift's e1RM (issue #912): a new lift, a layoff, a
rep range or tempo change, an RPE that looked off, a return from injury, or 6 weeks since the last
(pushed lifts only). Main lifts 3–5 reps at RPE 9; accessories and machine, cable and dumbbell lifts
may rep out. Stored as `sets.calibration`.
_Avoid_: Test set, max set

**Stall / fatigue**:
Signals from the e1RM filter (issue #913, `detectLiftStall`). A lift is stalled when its e1RM trend
is under a quarter of the expected weekly rate for the lifter's level with steady RPE; fatigued when
the reps left in it at a fixed load fall. Two fatigued lifts, or three stalled lifts making up half
of those judged, flag the lifter and call a deload.
_Avoid_: Plateau (that's the ladder PRP offers for a stalled lift)

**Plateau ladder**:
The next thing PRP suggests for a stalled lift (issue #914, `plateau.ts`), one at a time with Accept
or Not now: a rep-range change, a close variant, a paused tempo (main squat, bench and presses), then
one more set. A rung runs 3–6 weeks, then the lift returns with a calibration set. Accepted rungs
and Not nows are stored in `users.dpr_plateau`; everything else is derived.
_Avoid_: Plateau breaker

**Deload week**:
A PRP week that keeps the load and cuts the working sets to 60% (issue #915, `deload.ts`); every
call is STAY at last time's weight, reps at the bottom of the range, RPE 7 at most. It comes after 6
(novice), 5 (intermediate) or 4 (advanced) trained weeks, or sooner when the lifter is flagged
fatigued, and nothing is pushed that week. A missed-rep DOWN keeps its lighter weight.
_Avoid_: Light week

**Phase**:
A PRP block with no planned end (issue #917): a deload comes on the schedule above and each lift's
goal is a forecast from its e1RM estimate to the next deload. Fixed 6, 8 or 12-week blocks stay in
Advanced. Stored as a `dpr_blocks` row with `rolling` set; ended by the lifter or renewed from the
final e1RMs.
_Avoid_: Cycle, mesocycle (that's volume mode's name for set progression)

## Tempo

**Tempo**:
The seconds for the three phases of one rep (issue #845), in order: lowering (eccentric), pause at
the bottom (isometric), lifting (concentric). Written as three numbers joined by hyphens ("3-1-1").
Only the lift can be X, explosive. There is no pause at the top. Each lift in a routine has its
own, set from the routine's or the program's Tempo sheet (issue #850). Each workout keeps a copy of
the tempo it started with, which the lift's ⋯ menu can change for that workout; the summary then
offers to save it into the routine (issue #865). PRP keys a lift's history on it (issue #916): a new tempo starts a fresh comparison seeded from the old e1RM (a little lower for a slower one), and a lift that never had a tempo keeps all its history. The Tempo sheet's Apply suggested tempos sets the tier's tempo on lifts with none (isolation 3-1-1, machine compounds, rows and pulldowns 2-0-1, main lifts none; never deadlifts, Olympic lifts or singles).
_Avoid_: cadence, rep speed

**Tempo cue**:
One second of a running tempo during a set (issue #846): the first second of each phase is its
cue, said as a word ("Down", "Pause", "Up") or played as a sound, and each further second is a
tick. 3-1-1 plays "Down · · Pause Up", then repeats until End set. Starts after a 10-second
get-ready countdown. The set timer enables cues; muting one exercise lasts for that workout.
_Avoid_: metronome, beep

## Exercise preference

**Exercise preference**:
The user's Like or Dislike on an exercise (issue #795), set on the exercise sheet as Like / None /
Dislike, None being the default. Smart workouts, the program generator and Claude favour a liked
exercise and never pick a disliked one; the Replace list shows liked ones first and disliked ones
last, dimmed. Warm-up exercises have one too, and a built-in warm-up template leaves out
disliked ones. The user can still add a disliked exercise by hand, and Jim never changes a routine
because of it. Kept by slug, so it follows the exercise through a copy-on-write clone.
_Avoid_: Favourite, Never, hidden (hidden is Archive)

## Sick days

**Sick day**:
A calendar day the user marked as sick (issue #779), with an optional note. It never changes a
workout. It lowers its week's streak target by one, so a week sick enough to need no workout is
excused (it neither counts nor breaks the streak), and it pushes a running PRP block's end back a
day, like a layoff. A sick day can also hold a workout (#781): the workout counts as usual and
the day still shows as sick. Private to the user, like injuries.
_Avoid_: Illness, off day, rest day (a rest day is part of a program)

## Partner mode

**Partner**:
Someone training alongside the user, named for one workout (issue #891): a friend's username or any
name typed. With partner mode on (Settings → Advanced, off by default) the workout screen has a
You / partner switch, and the partner's sets are logged on the user's phone. They are kept apart
from the user's own sets (`partner_sets`), so they never count toward the user's history, PRs, PRP,
volume or streaks, and they stay in the user's account; nothing reaches the partner's own Jim
account. A partner's last time on a lift comes from earlier workouts with the same name.
_Avoid_: Guest, spotter, buddy, second lifter

## Gym cards

**Gym card**:
The membership card or key tag a gym scans at its door (issue #878), kept in Jim so the phone can
show it instead. Added by scanning it with the camera, reading a photo or screenshot, or typing the
number; Jim keeps the code exactly as scanned, in its symbology (Code 39, QR, …), and draws it again
in that symbology on a white panel. Optionally tied to a gym; the home gym's card opens from Lift.
The code is a door credential: sealed on the server, never shown to friends, admins, Claude or /v1
(ADR-026). NFC and RFID fobs and magnetic stripes can't be kept.
_Avoid_: Pass, ticket, membership (a membership is the deal with the gym, not the card), gym tag

## Injuries

**Injury**:
A hurt body area the user is training around, open from the day it is reported until it is marked
healed.
_Avoid_: Pain report, tweak, niggle

**Injury area**:
Where an injury is: one muscle from the controlled muscle list or one joint, with a side for paired
areas. A joint stands for the muscles around it.
_Avoid_: Body part, location, region

**Joint**:
An injury area outside the muscle list (knee, elbow, wrist, hip, ankle) that stands for a fixed set
of muscles around it.
_Avoid_: Body part

**Pain level**:
How much an injury hurts on one day, from 0 (none) to 10, logged by the user while the injury is
open. A day without a check-in has no pain level.
_Avoid_: Severity, pain score

**Pain check-in**:
The user logging today's pain level for each open injury, usually before a workout.
_Avoid_: Daily report, pain entry

**Healed**:
The state an injury enters when the user marks it so; it closes the injury. Jim may ask, but never
heals an injury on its own. A later flare-up in the same area is a new injury.
_Avoid_: Resolved, recovered, closed

**Affected exercise**:
An exercise whose primary or secondary muscles include the injury area's muscles while the injury
is open, or one the injury has an exercise rule for.
_Avoid_: Injured exercise, blocked exercise

**Exercise rule**:
How one injury treats one exercise, in place of the area-wide treatment: fine (no hint, PRP as
normal), limit (a weight cap and/or rep range), light (PRP's light day) or avoid (skip or swap),
plus an optional note. It applies while the injury is open, even to an exercise that doesn't work
the area's muscles. Set from the MCP or, with the Advanced switch on, Profile → Injuries.
_Avoid_: Injury override, exercise restriction

**Tracking only**:
Both injury switches on Settings → Advanced off (issue #731): "Injuries adjust PRP" and "Injury
suggestions". Injuries are still reported, checked in and healed, and affected exercises keep
their icon, but PRP ignores them and workouts show no go light / swap / skip hint. Each switch also
works alone, and both hold in Simple mode.
_Avoid_: Passive injuries, silent mode
