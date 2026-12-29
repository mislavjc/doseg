# The list of ZET's changes

`lib/suspensions.json` holds what ZET changes on its lines right now and in the
coming weeks. `/promjene`, line pages, line lists, `/karta` directions and the
`/karta` reach area all read it. The fields are explained in `lib/changes.ts`.
ZET's notices are at https://www.zet.hr/aktualnosti/izmjene-u-prometu/31

**Check the list.** Read ZET's page, make the list agree with it, then set
`checked` at the top to the time you did it (Zagreb time). Do this at least
every two days: on the third day `/promjene` stops saying "danas" and says when
the list was last checked.

**Add a change.** Copy an entry of the same kind and change it.

- `first` and `last` are the first and last day it applies. If ZET gives no
  end, set `last` to `null` and `review` to the day you will check again.
- `title` is shown in bold and `text` after it. `one` is the same for a single
  line, `full` is the opened item.
- `source` is ZET's page, `published` its date, `checked` today.
- `lines` lists the lines. A line that does not run gets `"suspended": true`.
  One that skips stops gets `notice`, one that runs a shorter route gets
  `partial`. Our times and directions follow these three; a line with none of
  them only gets the note. When ZET gives only how often it runs, put that in
  `notice.interval` ("u novogodišnjoj noći svakih 20 minuta"): the page shows it
  instead of departures on those days. Use the stop names from `data/linije/<broj>.json`.
- For a detour set `"kind": "trasa"`. Without it, or stops in `notice`, the check
  of live vehicles (`scripts/watch_vehicles.py`) reports the line as off route.
- When our times or stops do not include a detour and only the note says so, give
  the line `"detour": true`: on those days the notice stands above its departures.
  Not when the feed already runs the detour, as for 295 and 308.
- A map is optional. See below.

**Draw its map.** Copy a file in `scripts/change-maps/notices/`, name it after
the change's `id` (or `<notice id>-<line>` for the archive) and say what
changed in ZET's stop and street names. The fields are explained in
`scripts/change-maps/notice.ts`.

- A line's `kind` is `same` (as before), `runs`, `new` (also a detour) or
  `closed`. For a detour list ZET's streets in ZET's order; the script stops if
  two do not meet.
- `bun run build:change-maps --only <id>` writes the data and the images. It
  needs `data/osm/croatia.osm.pbf` (`scripts/setup-data.sh`), takes a minute the
  first time, and prints the names it had no room for. Look at both sizes.
  `side`, `at` and `quiet` move or hide one name.
- Fit the change, not the whole line. `say` puts words beside a line, where
  `{length}` becomes "570 m", measured on ZET's route. `leaves` names a line
  where it leaves the picture, `badge` and `note` go under an end stop.
- `relief` adds slopes, where the hill matters. Its elevation tile (46 MB, one
  download) ends at 16 E; a map that crosses it stops with an error.
- The top-level `note` says under the map what about it is not exact.
- Commit the images and the JSON together: the city fades under each name.

**End a change.** With a `last` day it ends by itself, nothing to do. When ZET
ends an open one, set `last` to its last day. Delete the entry some time later.

**A permanent change** goes to the archive instead: `data/promjene/entries.json`
when it has a map in `data/promjene/geom/`, `data/promjene/candidates.json`
when it does not.

Run `bun run test`, open a pull request, and it is live after the deploy. The
reach area on `/karta` follows from the next daily restart of its service.
