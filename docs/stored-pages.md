# Stored pages

A service worker (`lib/stored-pages/worker.js`, served at `/sw.js`) keeps the
last 20 pages a rider opened, so the next visit paints before the network has
answered. It must never show a timetable the server has not vouched for.

## Off switch

```sh
gh variable set STORED_PAGES --body off
gh workflow run deploy.yml
```

The next time a phone opens a stored page, the worker deletes its pages, removes
itself and loads the page from the network. `gh variable delete STORED_PAGES`
and another deploy switch it back on. A deploy by hand does not read the
variable: use `STORED_PAGES=off scripts/deploy.sh`. Reverting the code does the
same as the switch: without `/api/build` the worker removes itself.

## The rule

Every page marks with `<TimetableCut />` where facts from the timetable start.
On a repeat visit the worker

1. sends what is above the cut at once: menu, title, search, map;
2. asks `/api/build` which build is live, during that same visit;
3. sends the rest only if the stored page is of that build.

Timetable data reaches a page only through a build, so the same build means the
same timetable. There is no period in which a stored timetable is trusted
without asking.

| What happens | What the rider gets |
| --- | --- |
| midnight | Nothing to expire. The page holds the tables of every day and the list of holidays, not which day is today; the phone's clock picks the day when the page opens. |
| a new timetable, or any deploy | The build differs: all stored pages are deleted and the page reloads from the network. No stored time is shown. |
| a deploy in progress | The old build answers until the new one is ready, so its pages stay right until then. After that, as above. |
| a server that does not answer, no signal, a hotel login page | The title, and a note that the timetable cannot be checked, with a retry. It reloads by itself when the signal is back. |
| planned downtime with the outage fallback attached (`workers/outage-fallback`) | It answers `/api/build` with the build its copies are from. A stored page of that build shows in full, any other gives way to the copy. `/karta` gives way to the fallback's notice. |
| a rollback | The same as a deploy. |

A tab that stays open is not opened again, so `components/open-tab-check.tsx`
asks `/api/build` when the rider comes back to it, when the signal returns, and
after every tap. On another build it deletes the stored pages and reloads. Until
the answer arrives, one round trip, the tab shows what it showed before; without
an answer it stays as it is.

A title above the cut can be from the previous build until the answer arrives:
one round trip.

`/karta` is rendered per request and prints the current time, so only its top is
ever reused. Next marks such pages with `x-nextjs-postponed`.

## What is stored

`/`, `/karta`, `/linije`, line pages and stop pages, without query parameters
other than `?stanica=`. The first visit fetches its page a second time to store
it (about 43 KB), except with data saver on. Scripts, fonts and images stay in
the browser's own cache. All other addresses never reach the worker.

## Changing it

- A page joins by rendering `<TimetableCut />` and being listed in `PAGES`.
  Nothing above the cut may hold a departure, a frequency, or a first or last
  time.
- Browsers fetch `/sw.js` past their cache on a visit, and the route sends
  `no-store` so Cloudflare keeps no copy. A changed worker takes over at once.
  Change the name in `STORE` when the stored format changes: old stores are
  deleted.
- `worker.test.ts` holds the rules one by one, `e2e/stored-pages.spec.ts` runs
  them in a browser.
