# Wrong route lines in ZET's feed

ZET's feed says which streets a line takes, and on a few lines it is wrong:
every bus takes other streets, and those are the regular route. Such stretches
are listed by hand in `lib/route-lines.json`. This is not for detours, which go
in `lib/suspensions.json` (`docs/changes-list.md`).

The Rust crate puts the right streets into the line before anything uses it
(`transit/src/route_lines.rs`): line pages, stop pages, lengths and
`/statistika`, which follow at the next regeneration. `/karta` never draws ZET's
line: its directions join the stops with straight lines.
`scripts/watch_vehicles.py` compares vehicles with the same line, so it is quiet
about these stretches and still notices a real detour there.

- `lines` and `toward`: the lines, and the last stop of the direction.
- `streets`: the streets the buses take, in order.
- `evidence`, `sources`, `seen`: the trips counted, where the regular route is
  published, and the day of the count.
- `feed`: the wrong stretch as the feed draws it, `[longitude, latitude]`.
- `driven`: the right one from OpenStreetMap, in the driving direction. It
  begins and ends where `feed` does.

- `missedStop`, optional: a stop in the timetable that the buses turn off before.
  Its `note` is shown on that stop's page, in that direction on the line pages and
  in `/karta` directions (`lib/missed-stop.ts`). It says only what was seen, and
  when. It goes with the entry, and by itself once the line we draw passes the
  stop.

**Add one** only when no vehicle was seen on the feed's stretch, many were seen
on the other streets, and a source gives those as the regular route.

**When ZET changes the line**, the entry no longer matches (25 m) and does
nothing: the feed wins. The issue "Live vehicles do not match the timetable"
then says the entry can go. Check the new line first.
