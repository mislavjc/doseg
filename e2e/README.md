# e2e

Playwright tests against a production build (`next build && next start`),
run by the `e2e` job in `.github/workflows/ci.yml` on every PR.

| file                    | what it proves                                                                                                                                                     |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `smoke.spec.ts`         | every route family answers 200 with no console errors, page errors or CSP violations; OG images render; `/?lat=` redirects to `/karta`                             |
| `behaviour.spec.ts`     | `/karta` map click paints an isochrone and fills the reach panel, the minutes toggle refetches, the `/bajs` station popup opens, the tram map legend and zoom work |
| `mobile.spec.ts`        | the `/karta` bottom sheet opens and closes (Pixel 7)                                                                                                               |
| `my-stop.spec.ts`       | on a line page: picking a stop, remembering, sharing and clearing it, geolocation outcomes, offline, no JavaScript, no sideways scroll at 320px                    |
| `early-departures.spec.ts` | on a line page: the next departures show before the scripts load, and React takes over without a change, an error or a CSP violation |
| `changes.spec.ts`       | `/promjene`: one line's changes, opening a change, an old list, no JavaScript |
| `svg-text-size.spec.ts` | every SVG chart label on `/statistika/podaci` renders at 12 or 16px, at 390 and 1440 wide, with all sections expanded                                              |
| `budget.spec.ts`        | a line page stays within its script and image weight on a phone, and nothing in its head blocks the first paint                                                    |
| `stored-pages.spec.ts`  | a second visit through the service worker: title first, departures only after the server confirms the build; midnight, a new timetable, no signal, the off switch  |
| `visual.spec.ts`        | full-page screenshots of the editorial pages, the line directory and three line pages on a pinned timetable, desktop and Pixel 7                                   |

## Commands

```bash
bun run e2e          # build, serve, run everything
bun run e2e:update   # same, and rewrite any screenshot that changed
bun run e2e:record   # re-record upstream fixtures from the live services, then update screenshots
bun run e2e:record-missing  # record only requests that have no fixture yet; keeps the rest
```

Pass Playwright flags after `--`, e.g. `bun run e2e -- visual -g statistika` or
`bun run e2e:update -- visual`. `E2E_SKIP_BUILD=1` reuses the last build.

All three go through `scripts/e2e.sh`, which runs the suite inside
`mcr.microsoft.com/playwright:v<version>-noble`, the image the CI job runs in.
Screenshots are compared with zero colour tolerance, and they only match when
they are rendered with the same fonts and rasterizer, so this is the only
supported way to run the suite. You need Docker. On an arm64 Mac, Docker
emulates amd64, which is slow but gives the same pixels. Linux x86_64 machines
(cloud agents included) run it natively. Keep the image tag in
`.github/workflows/ci.yml` on the `@playwright/test` version.

**After an intended visual change** (a redesign, a copy edit), run
`bun run e2e:update`, look at the diff in `e2e/__screenshots__/`, and commit
it with the change.

## Two builds, two data sets

`e2e/serve.ts` builds the app twice:

- **Pinned data** (port 3201) for `visual.spec.ts`. `DATA_DIR` points at
  `e2e/fixtures/data`, and `e2e/fixtures/data/public` replaces the line hero
  images. A timetable refresh does not move these screenshots; a layout, style
  or copy change does.
- **Committed `data/`** (port 3200) for every other test, so a refresh PR still
  has to build and render its own data.

`changes.json` exists only here: a made-up list of ZET's changes around
`E2E_NOW`, which `/promjene` reads instead of `lib/suspensions.json`, so an edit
of the real list does not move its screenshot.

The pinned files are copies from commit 5d2c5a6 (feed of 2026-12-17). Data that
no refresh touches (`districts.geojson`, `promjene/`, POIs) is symlinked to
`data/`. Only the lines that tests open are pinned; other line and stop pages in
that build are 404s. `app/linije/*.test.ts` read the same line files through
`pinnedLine()`. `feedDates` and `specialDays` were added by hand: line 109 runs a
made-up reduced weekday on `E2E_NOW`'s date, so its screenshots cover a day that
differs from the ordinary timetable; lines 1 and 31 cover ordinary days.

When a page starts reading a new data file or field, add it to
`e2e/fixtures/data`, run `bun run e2e:update` and review the screenshots.

## Determinism

- Visual tests run `settle()` (`e2e/helpers.ts`) first. It scrolls the page
  top to bottom half a viewport at a time so every `MountWhenNear` section
  mounts, scrolls back up, and waits until the network is idle and the DOM has
  not changed for 500ms.
- Masked regions: `<time>` elements, the scrollspy section navs (which link is
  highlighted depends on scroll history), and every MapLibre map (it fades
  labels and tiles in on its own clock). Maps are covered by the behaviour
  tests.
- No retries. A flaky test should fail.

## Hermetic by construction

CI has no OTP, no isochrone server and no business calling live feeds, so
nothing leaves the machine during a run:

- `e2e/serve.ts` starts a fixture server (`e2e/upstream/server.ts`) and points
  `ISOCHRONE_URL` and `OTP_URL` at it.
- `e2e/upstream/preload.ts` is loaded into `next build` and `next start` with
  `NODE_OPTIONS=--import`. It sends every server-side `fetch` to a non-loopback
  host (nextbike GBFS, ZET RT, Photon, Nominatim, Overpass) to the fixture
  server, and freezes `Date` at `E2E_NOW` (`e2e/env.ts`, a weekday morning
  inside the committed GTFS window).
- `e2e/test.ts` routes every cross-origin browser request (CARTO style, tiles,
  glyphs) to the same fixture server, pins the browser clock to `E2E_NOW`, and
  adds the production CSP, read from the `Caddyfile`, to every document.
- Anything the fixture server has no recording for answers 504 and is listed
  when the run ends; `e2e/teardown.ts` fails the run on any such miss.
- `e2e/upstream/preload.ts` also reports what Next finds wrong while rendering a
  route ("Next.js encountered..."), which `next start` only logs behind a page
  that answers 200. `e2e/teardown.ts` fails the run on it.
- Overpass always answers 503 (a real answer makes `lib/overpass.ts` rewrite
  `data/poi-snapshot.json`), so POIs come from the committed snapshot.
  Plausible is answered with an empty 202 and never recorded.

## Re-recording fixtures

Fixtures live in `e2e/fixtures/upstream/<host>/<hash>.{json,body}`, one pair
per request (method, URL and request-body hash). Re-record when a test needs a
request that was never recorded (the teardown error names it), when the GTFS
feed rolls and `E2E_NOW` moves, or when you want fresher live data:

```bash
bun run e2e:record
```

When only a few requests changed (a new query parameter, a new page), use
`bun run e2e:record-missing`: it replays every existing recording and records
only what is missing, so live data elsewhere stays frozen and the screenshots
do not move. Delete the recordings the old requests used.

`bun run e2e:record` deletes the recordings, runs the whole suite with `E2E_RECORD=1`, and lets
the fixture server forward each request to the real upstream and save the
answer. The isochrone and RT endpoints are recorded from production
(`https://doseg.hr`, override with `E2E_ISOCHRONE_UPSTREAM`); OTP from
`E2E_OTP_UPSTREAM` (default `http://localhost:8080`, only needed if a test
starts using `/api/route`). Live data changes between recordings, so the same
command also rewrites the screenshots: review both diffs before committing.
