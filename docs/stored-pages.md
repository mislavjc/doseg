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

| What happens                                                                   | What the rider gets                                                                                                                                                                                                                                             |
| ------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| midnight                                                                       | Nothing to expire. The page holds the tables of every day and the list of holidays, not which day is today; the phone's clock picks the day when the page opens.                                                                                                |
| a new timetable, or any deploy                                                 | The build differs: all stored pages are deleted and the page reloads from the network. No stored time is shown.                                                                                                                                                 |
| a deploy in progress                                                           | The old build answers until the new one is ready, so its pages stay right until then. After that, as above.                                                                                                                                                     |
| no signal, an error, a hotel login page                                        | The title, and a note that the timetable cannot be checked, with a retry. It reloads by itself when the signal is back.                                                                                                                                         |
| a server that takes the question and says nothing                              | The same note after 5 seconds. The note asks again every 3 seconds and reloads once there is an answer.                                                                                                                                                         |
| a page that fails although `/api/build` answers                                | The note. It loads the page again by itself once. If that fails too, it waits 10, 30 and then 60 seconds between tries, and up to half as long again. The retry link works at once. `/karta`, which comes from the server each time, gets 10 seconds to arrive. |
| planned downtime with the outage fallback attached (`workers/outage-fallback`) | It answers `/api/build` with the build its copies are from. A stored page of that build shows in full, any other gives way to the copy. `/karta` gives way to the fallback's notice.                                                                            |
| a rollback                                                                     | The same as a deploy.                                                                                                                                                                                                                                           |

WebKit puts off painting a page that is still arriving, so the worker does three
things for it. WebKit wants more than 200 characters besides spaces: the worker
adds hidden ones after the top and takes them out again before React starts. And
the note ends the document; a script in the note does the waiting. That script
also gives up on what is still loading, because WebKit waits for fonts too. They
are normally in the browser's cache.

A title above the cut can be from the previous build until the answer arrives:
one round trip.

`/karta` is rendered per request and prints the current time, so only its top is
ever reused. Next marks such pages with `x-nextjs-postponed`.

## Open tabs

A tab that stays open is not opened again, so `components/open-tab-check.tsx`
asks `/api/build` when the rider comes back to it, when the signal returns and
after every tap. On another build it deletes the stored pages and reloads. What
shows before the answer depends on when this tab last had its build confirmed
(`lib/stored-pages/open-tab.ts`):

| Last confirmed                                | Until the answer                                               | Without one: no signal, or 5 seconds of silence                            |
| --------------------------------------------- | -------------------------------------------------------------- | -------------------------------------------------------------------------- |
| within 10 minutes                             | the page as it is, so taps do not wait                         | the page as it is, until the 10 minutes are over                           |
| longer ago, and the page was on the screen    | the part above the cut; the rest is hidden and keeps its space | the page again, with a bar that says when it was last checked, and a retry |
| longer ago, and the page was opened by a tap  | the part above the cut                                         | a note in place of the timetable, with a retry                             |
| on another service day, which changes at 3:00 | the part above the cut                                         | the note                                                                   |

A browser that is closed and opened again, or goes back to a page, may show its
own copy without asking the server. No header prevents that in Safari. Such a
page counts as never confirmed: its times wait for the answer, and without one
the note shows. `lib/stored-pages/restored.ts` recognises it before the first
paint, by what the browser says. An ordinary open, a tap and a reload are not
affected, and a page from the worker is released by the worker, which has just
asked.

`/promjene` is not stored, but it has a cut too, so its list follows the same
rules as the timetables.

A late answer still counts. A tab in front asks again every 9 minutes, so a rider
who is using the site never waits, and every minute while nobody answers. The
worst case is a rider without a signal: the timetable they see can be replaced on
the server for up to 10 minutes before the page says that it was not checked.

A phone shows its own picture of the tab while it switches back to it. The page
cannot change that picture.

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
- `worker.test.ts` and `open-tab.test.ts` hold the rules one by one, `e2e/stored-pages.spec.ts` runs
  them in a browser.
