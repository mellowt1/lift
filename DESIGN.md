---
name: Lift
description: A Hevy-style workout logger for the gym floor, dark only, on the shared kit. One blue for what is yours to do, green for done, gold for records; everything else is white and grey.
---

# Design System: Lift

## Overview

Lift is used one-handed between sets: 60 to 120 seconds of rest, a sweaty thumb, the phone on a bench. The bar is Hevy: a set table you read at a glance and one tap to log. It sits on the shared kit approved on 2026-12-06 (the same token names as To-do), so the curve, timings, corners, press feel and sheets match Paul's other apps. The kit's tokens live at the top of `app/app.css`; the workout screen follows the approved artboard "Lift · with the kit" (Claude Design canvas HNEo3LmAvLwd68uYsuddRz).

## Colors

Dark only. Text is white at three fixed alphas; every text and background pair is at least 4.5:1, every ring and edge at least 3:1.

| Token | Value | Use |
|---|---|---|
| `--bg` | #0B0C0E | the ground |
| `--card` | #15171A | raised: cards, the set you are on, a closed exercise |
| `--card2` | #1E2125 | cells, fields, sheets, the rest bar |
| `--pill` | #2A2E33 | pills, and anything that sits on a sheet |
| `--ink` / `--ink2` / `--ink3` | white .92 / .6 / .5 | text; .5 still reads 4.6:1 on a pill |
| `--ring` | white .38 | an empty tick (3.5:1) |
| `--accent` | oklch(.72 .12 260) | blue text and icons (5.5:1 on a pill) |
| `--accent-bg` | oklch(.56 .15 260) | blue fill, white text 4.7:1 (Finish, Start) |
| `--edge` | oklch(.66 .13 260) | the current set's edge, focus rings |
| `--good` / `--good-row` | oklch(.68 .14 160) / #0E1D19 | the tick, done text / a done row |
| `--danger` / `--danger-bg` | oklch(.70 .17 27) / oklch(.55 .19 27) | red text 5.6:1 / red fill, white text 5.3:1 |
| `--gold` | #E8B04B | records |

### Named rules
**The One Blue Rule.** Blue means your action, the set you are on, or the rest timer. Nothing else is blue: charts, muscle bars, going-up arrows, exercise names, the today dot and chosen chips are white or grey.

**Green Is Done.** A ticked set, a finished exercise, a rest that is up. Never decoration.

**Red Is Due Or Danger.** Discard, delete, a warning. Gold is only for records (the PR chip, the record weight).

**No Dimming For Little Work.** Find shows every muscle at full strength; a low count is a short bar, not a faded row.

## Typography

Barlow (400 to 700) for text, 16px / 1.4 body. Barlow Semi Condensed (`--cond`) for screen heads (32px 700), the next routine's name (52px) and big numbers. Numbers are tabular everywhere they change: the clock, volume, kg, reps, the rest time.

On the workout screen: the workout name 19px 600 with its clock 14px; stats 13px labels over 19px 600 values; the open exercise 20px 600, a closed one 18px; the table head 12px uppercase at .06em in `--ink3`; set numbers 17px 600; kg and reps 18px 600; last time 15px in `--ink3`; the rest time 30px 700.

## Shape, size and press

- Corners: `--r-1` 6px chips, `--r-2` 12px rows, fields, cards and buttons, `--r-3` 20px sheets and the rest bar, `--r-pill` round. The kg and reps cells are `--r-cell` 8px.
- Size: every tap is at least `--tap` 44px; rows are `--row` 52px; set rows are 56px. Where the drawn control is smaller (the rest chip, the workout name), an unseen margin makes up the 44.
- Press: everything pressable scales to .97 over 120ms. A touchstart listener makes WebKit show `:active`.

## Sheets

Top corners 20px, a grabber, then a title row with one round 44px close (✕) on the right; no Cancel rows. The main action sits at the bottom. A pull down closes it. In over 450ms, out over 200ms. Inside a sheet, cells move one grey lighter (`--pill`) so they read on `--sheet`.

## The workout screen

- **Top:** minimise chevron, the workout name and clock in the middle, a blue Finish. One stats line under it: Volume and Sets.
- **The open exercise:** the one you are on. 48px round photo, name, ⋯ (note, reorder, swap, remove). Then the blue rest chip (stopwatch + "Rest 1:30", tap to change), the rep target, and the suggested weight (tap for why). Then the table: Set · Last time · kg · Reps · tick.
- **Closed exercises:** every other one is a card with its 44px round photo, name, the blue rest, then target and last time, or "2 of 5 sets done", or a green "✓ 3 sets done" with the best set. A tap opens it. Finishing the open one opens the next one with sets left.
- **The rest bar:** a floating card 12px from the edges, `--card2`, 20px corners. "Rest" and the time on the left, −15 / +15 / Skip as round pills, a 4px progress bar under them. Minimised, a resume bar shows the workout's name.

### Set row states

| State | Row | Cells and values | Tick |
|---|---|---|---|
| Done | `--good-row` wash | no cell fill, values `--ink` | filled green, dark check |
| The set you are on | `--card`, 3px `--edge` left border | `--card2` cells, values `--ink` | empty `--ring` |
| Later | the ground | `--card2` cells, values `--ink3` | empty `--ring` |

Set numbers are white; W, D and F letters are `--ink2`. A record weight turns gold with the PR chip above it. The done row is solid, not see-through, so the red swipe-to-delete layer under it stays hidden.

## Motion

One curve, `--ease` cubic-bezier(.32, .72, 0, 1). `--ease-out` cubic-bezier(.23, 1, .32, 1) is only for a stroke that draws. Four timings: press 120ms, exit 200ms, move 300ms, sheet 450ms. Nothing bounces, pops, overshoots or loops except a running clock.

**Ticking a set:** the tick fills green over 120ms and its check draws (stroke-dashoffset) over 200ms on `--ease-out`; the row's green wash fades in over 200ms; the blue edge and raised fill move to the next set over 300ms; the rest bar glides up over 450ms. Unticking runs it backwards.

**Exercise photos** cross-fade between the two frames four times, then rest; a tap plays them again.

**Reduce Motion:** every timing becomes 150ms and nothing slides: the rest bar and sheets fade, the check fades instead of drawing, presses dim instead of scaling, and the photos hold still (a tap shows the other frame).

## Keep (Paul asked for these)

- The exercise photos: round, 48px on the open exercise, 44px on closed cards.
- The blue per-exercise rest timer, with the stopwatch, tap to change.
- The Hevy set table and one-tap logging: the tick accepts the suggested kg and reps.
- The PR chip on the weight, W/D/F sets, swipe left to delete with Undo, reorder, add a routine mid-workout, notes, the next-weight line with its why, microwave-style time entry for holds.

## Don't

- Don't use blue for anything that is not your action, the current set or the rest timer.
- Don't add bounce, pop, confetti, stamps or pulses; a finished set is a filled tick and a wash.
- Don't fade text below `--ink3` or dim rows to show "less"; use size or a grey value that keeps 4.5:1.
- Don't put a Cancel row in a sheet; the ✕ closes it.
- Don't add a light theme, a second typeface or a second accent.
- Don't change the storage key `lift.v1`; new fields stay optional.
