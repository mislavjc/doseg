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
  them only gets the note. Use the stop names from `data/linije/<broj>.json`.
- A map is optional: `data/promjene/maps/<id>.json`, the `ChangeMapData` shape.

**End a change.** With a `last` day it ends by itself, nothing to do. When ZET
ends an open one, set `last` to its last day. Delete the entry some time later.

**A permanent change** goes to the archive instead: `data/promjene/entries.json`
when it has a map in `data/promjene/geom/`, `data/promjene/candidates.json`
when it does not.

Run `bun run test`, open a pull request, and it is live after the deploy. The
reach area on `/karta` follows from the next daily restart of its service.
