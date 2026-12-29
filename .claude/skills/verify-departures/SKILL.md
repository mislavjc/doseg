---
name: verify-departures
description: Check that line and stop pages can only show a departure that ZET's timetable has, on the right day, and that they say so when they do not know. Use before pushing any change to app/linije/departures.ts, service-day.ts, stop-times.ts, every-minute.ts or next-times.tsx, lib/suspensions.*, transit/src/line_pages.rs or stop_pages.rs, or when a rider reports a wrong departure.
---

# Verify the next departure

A wrong time makes someone miss a bus. `nextDepartures()` in
`app/linije/departures.ts` is the one place that picks the next departure on a
line page. It answers with departures and where each was read, with `none`, or
with `unknown`. It never fills a gap with the ordinary timetable.

## Run

```sh
bun run verify:departures                       # model and reference, about 90 s
python3 scripts/check_departures.py <zet.zip>   # pages against ZET's raw feed, about 20 s
bun .claude/skills/verify-departures/break.ts   # does each check still notice a break, about 10 min
```

`bun run test` in CI runs the reference on every change. `regen-data-gate.py`
runs `check_departures.py` on every new feed before its pages are published.
The model runs only by hand, because `tla` is young. The raw feed is not in git:
use `data/gtfs/zet.zip`, or download it with `scripts/fetch_zet.py`. It must be
the feed the pages were made from (`data/gtfs/checksums.sha256`).

`DEPARTURES=all bunx vitest run app/linije/every-departure.test.ts` asks at every
stop on every day of the feed. It takes about 75 minutes; run it after a change to
the decision itself.

## Rules

| In plain words                                                                                        | What checks it          |
| ----------------------------------------------------------------------------------------------------- | ----------------------- |
| A departure that has left is never shown as next, and one is "sada" until its minute is over          | every-departure.test.ts |
| None is skipped; two trips in one minute are one time                                                 | every-departure.test.ts |
| Trips after midnight belong to the day before, holidays run their own table                           | every-departure.test.ts |
| A suspended line has no departures                                                                    | every-departure.test.ts |
| When ZET gives only an interval for a day, its times are never shown                                   | suspension.test.tsx     |
| Outside the feed's days, and at night after the clocks change, the answer is `unknown`                | every-departure.test.ts |
| A page in view is right; after a wake nobody announced, within 5 seconds                              | every-minute.tla.ts     |
| Every departure on a line page is in ZET's feed for that day, direction and stop, and none is missing | check_departures.py     |
| A stop page's first and last weekday departure are those of its lines in the feed; its day runs from 3:00 to 3:00 | check_departures.py     |

`every-departure.test.ts` works out each answer a second way: it writes down the
instant of every departure in the feed and reads off the first ones. It shares
`currentNow()` and the suspension list with the code, so an error there would not
show. Keep it slow and simple. Do not import anything else from the code it checks.

## Bounds and what is left out

- The reference asks a third of each line's stops and terminals, on one day each,
  at every minute in which an answer can change. Eight lines are also asked
  on holidays, on both clock changes and at the ends of the feed.
- The autumn clock change is the current feed moved 31 weeks on. No real feed for
  it has been seen.
- `check_departures.py` lets up to 1 % of stop pages differ, with a warning, since
  which platforms make up a stop is a judgement. Line pages must match exactly.
- The model covers one page for 80 seconds that hold two minute changes, with
  timers that stand still while the page is paused. It does not cover a browser
  that slows timers of a page in view.
- Not covered: whether ZET keeps to its timetable, live delays, `/karta`, the
  times on ZET's own notices for shortened lines (`lib/suspensions.json`), and the
  intervals ("svakih X min").

## When something fails

1. Read the first difference: stop, moment, what was shown and what is right.
   Look the trip up in the raw feed. That decides which side is wrong.
2. If the code is wrong, fix the code. If the reference is wrong, say in the
   commit which departure shows it. Never relax a comparison to pass.
3. A new rule needs an entry in `break.ts` that breaks the code and is caught.
   `STALE` there means the code changed and the entry must follow.

## In step with the code

Covered: `departures.ts` (`nextDepartures`, `departuresOn`), `service-day.ts`
(`tableKeyOn`, `tableRows`), `stop-times.ts` (`stopBoard`, `terminalSchedule`),
`every-minute.ts`. Last confirmed at commit `32908ec2`. Move it only after reading the
changes to these files since then and running all three commands.
