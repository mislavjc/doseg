# AGENTS.md — working on doseg

Doseg is a Zagreb transit reachability site: an isochrone map (`/`), an
editorial statistics page (`/statistika`), and 154 statically generated line
pages (`/linije/[broj]`). Next.js App Router + Tailwind v4 on the front, a
Rust crate (`transit/`) for routing and data generation, OpenTripPlanner as
the GTFS source of truth.

## Design system

**Before building or changing UI, read [DESIGN.md](DESIGN.md).** It is the
single source for tokens, the two type sizes, colour, corners, icons, which
primitive goes where, copy rules (kvart, hyphens, nominative stop names,
`plural()`), the Paper-first workflow and Mislav's taste rules.
`lib/design-rules.test.ts` and the icon rule in `oxlint.config.ts` enforce
what can be checked; don't restate those rules here, change DESIGN.md.

The Central icon package's preinstall license check wants
`CENTRAL_LICENSE_KEY`, but bun blocks dependency scripts, so `bun install`
(locally, in CI, and in the Docker build) works without it.

## Data and asset pipelines

- **Committed `data/*.json` comes from the Rust crate** (`transit/src/`),
  which queries OTP GraphQL — never parse the GTFS zip in TS. Line pages:
  `cargo run --release --bin transit-scorer -- --line-pages` (needs OTP on
  :8080 and the isochrone server on :3002; writes `data/linije/`). Types are
  exported to `lib/generated/` via ts-rs (`cargo test` regenerates them) —
  never hand-edit that directory.
- **Visual assets come from `scripts/*.ts`** (bun). Line hero maps:
  `bun scripts/build-line-heroes.ts` — CARTO's dark-matter basemap
  re-rendered from `data/osm/croatia.osm.pbf` (`scripts/lib/osm-basemap.ts`:
  buildings, major road fills, rail dashes, cut by casings at the style's
  per-zoom widths, fitted per zoom against the old CARTO heroes) into
  blue/white duotone PNGs in `public/linije/` + crop bounds in
  `data/linije/hero-meta.json`. Stop, kvart, home and bajs heroes share the
  engine (`scripts/lib/dither-crop.ts`). No tile service: CARTO's raster
  tiles began returning an API-key placeholder in Nov 2026.
  Parameter signatures make re-runs incremental; parsed geometry caches in
  `.cache/`. The data gate fails on blank or near-uniform heroes.
- Regenerate both when the GTFS feed rolls (feed window is visible in
  `data/linije/index.json`), then commit the outputs — prod gets data and
  images via git → Docker, no upload step.
- **Maps of ZET's changes** (`/promjene`, line pages) come from
  `bun run build:change-maps`: one notice file each in
  `scripts/change-maps/notices/`, the same OSM file as the heroes, images in
  `public/promjene/`. How to add one: `docs/changes-list.md`.
- **POI popup photos** come from `bun run build:poi-photos` — Overpass
  (POIs with a `wikidata` tag) → Wikidata P18 → Commons thumb URL + credit,
  written to `data/poi-photos.json` (keyed by OSM id, joined at runtime in
  `lib/overpass.ts`). ~25 notable POIs today. Re-run when the POI set
  changes and commit; it hits live APIs so it is never part of `build`.
- **Hospitals on kvart and address pages** come from `data/hospitals.json`, kept
  by hand with a source per entry, not from OSM's `amenity=hospital`, which also
  covers private, children's and prison hospitals. A new hospital in
  `data/poi-snapshot.json` fails `lib/hospitals.test.ts` until it is checked and
  added. The scorer times the trip from each kvart to the `general` ones
  (`hospitalTrips` in `data/district-scores-*.json`).
- **Line pages show the next departures before React loads**: an inline script
  bundled from the same components, `app/linije/early/`. After changing
  anything `early/show.tsx` imports, run `bun scripts/build-early-departures.ts`
  and commit `script.generated.ts`; `bun run test` fails when it is stale.
- **What ZET changes without changing its feed** (suspended or shortened lines,
  detours, closed stops, holiday timetables) goes in `lib/suspensions.json`, the
  one list behind `/promjene`, line pages, line lists and `/karta` directions. How
  to add, end and check an entry: `docs/changes-list.md`; fields: `lib/changes.ts`.
  Entries end by date without a deploy. Without a known end, the health watchdog
  raises an alert from the `review` date. The `/karta` reach area follows from
  the next daily restart of the isochrone service; generated pages never do.
  New line-page copy about how often, when or how far the bus runs takes a class
  from `ordinaryCopy()`, which hides it in the browser meanwhile.
  `scripts/compare-zet-timetables.ts` finds where our pages differ from ZET's
  printed timetables.
- **Live vehicles against the timetable**: the health watchdog runs
  `scripts/watch_vehicles.py`, which keeps one issue, "Live vehicles do not match
  the timetable", with an entry per line. A dark line is not proof that it does
  not run (buses drop out of ZET's data for hours or days): check ZET before
  editing `lib/suspensions.json`. It never changes pages.
  Where ZET's route line itself is wrong, it uses `lib/route-lines.json`
  ([docs/route-lines.md](docs/route-lines.md)).
- **`.dockerignore` allowlists `data/`** — if a page needs a new data file
  at build time, add it there or the server build fails while local builds
  pass.

- **Repeat visits are painted by a service worker** (`lib/stored-pages/`) before
  the network answers. Put every timetable fact below the page's
  `<TimetableCut />`; rules and the off switch: [docs/stored-pages.md](docs/stored-pages.md).

## Verification before pushing

`bun run typecheck`, `bun run lint` (oxlint), `bun run knip` and `bun run dup` (jscpd, ceiling in `.jscpd.json`) must be clean (lint caps functions at
90 lines — split JSX into subcomponents). Rust: `cargo fmt -- --check` and
`clippy` run in CI. `bun run build` statically generates all line pages, so
it catches data/loader regressions. The dev server runs behind portless at
`https://doseg.localhost` (port 3000 is a different app). Deploys go through
GitHub Actions on push to main with health-check rollback.
