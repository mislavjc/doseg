# Publishing timetable data

`update-data.yml` merges its own data PR and deploys it. Code PRs are always
merged by hand.

## Off switch

```sh
gh variable set DATA_AUTO_PUBLISH --body off
```

Unset or `on` publishes; any other value leaves data PRs open for a manual merge.
A run already in progress keeps the value it started with. To stop that one too, open
an issue titled `Stop data publishing` (works from a phone; only the owner's or a
collaborator's counts). Every run looks for it right before merging, so nothing is
published until it is closed. Converting a data PR to draft holds that one PR.

## What has to be true

`scripts/publish_data.py` merges only when all of this holds in one run:

- The live routing sync succeeded, and `regen-data.sh` finished. It pushes only
  after `regen-data-gate.py` passes.
- The PR is open, not a draft, from this repository, opened by the Actions bot,
  and on the `gtfs-refresh-*` branch derived from the feeds this run selected. PRs
  for older feeds have other branch names and are never considered.
- Its head is one `bot@doseg.hr` commit on the exact main this run started from,
  its recorded checksums are the selected feeds, and it touches only generated
  data and hero images.
- Every started `ci.yml` run on that head SHA succeeded, main has not moved, and
  the public site is healthy. The merge moves main to that tested commit itself, and
  GitHub rejects it if main moved in the last second.

- It does not lose too much compared with main's committed data (below).

Otherwise the PR stays open, the run fails and the "GTFS refresh needs attention"
issue gets a comment. A later run does not pick up a PR left behind by an earlier
one: it fails again until someone merges the PR, or closes it and deletes its
branch so the next weekday run regenerates it.

GitHub starts no `push` workflows for a merge made with `GITHUB_TOKEN`, so the run
dispatches `deploy.yml` and `ci.yml` on main itself. It then waits up to 25 minutes
for `https://doseg.hr/api/health` to report the merge commit, or a newer main commit
that contains it, and alerts if it does not.

## On the server

`refresh-gtfs.sh`, `regen-data.sh` and the deploy share `/opt/doseg.lock`.

- Pages are generated in `/opt/doseg-regen`, never in `/opt/doseg`, which the live
  app reads. It is removed at the end of every run.
- A ZET feed with a lower `feed_version` than the one in use, or without one, is
  refused. If ZET really did go back, run
  `ALLOW_OLDER_FEED=1 bash scripts/refresh-gtfs.sh --download` on the server; the next
  run then publishes its pages.
- `data/gtfs/applying` exists while new feeds are being applied. If a run is cut off,
  the next refresh goes back to the previous feeds before doing anything else.
- When ZET or HŽPP cannot be fetched or fails a check, the server still moves to
  today's service day on the feeds it has, and the run fails and alerts.
- A failed deploy returns to `refs/deployed/healthy`, the last commit that passed its
  health check there.

Routing and pages change together. The daily run only stores new feeds
(`data/gtfs/feeds`, newest pair in `data/gtfs/next`) and generates their pages from a
second OTP, which needs up to 3 GB while it runs. The deploy then moves routing to the
feeds recorded in the commit it ships, and moves it back if it rolls back. The map is
unavailable for the minute or two OTP takes to start, as before.

The exception is a held or failed data PR. When the feed in use has no service on one
of the next three days, counting today, the daily run moves routing on without waiting,
and pages stay behind until the PR is merged. Deploys never move routing to a feed that
is about to run out.

After changing any of this, use the `verify-timetable-update` skill.

## Held for a person

Page generation still succeeds, but the PR waits for a manual merge and the issue
comment names the exact lines or stops when, compared with main:

- any tram line is gone, or more than two lines in total
- the number of stops falls by more than 1%
- tram or bus departures fall by more than 10%
- a line with departures drops to zero, or a line with 20 or more a day loses at
  least half

A line or stop counts only if it is in the index and has a page. The start of the
summer timetable is expected to be held. If the change is real, merge the PR.

## Reverting a bad publish

Nothing rolls back on its own, apart from `deploy.yml` restoring the previous
build when its health check fails. The run summary names the previous published
commit and the merge commit.

```sh
gh variable set DATA_AUTO_PUBLISH --body off   # first, or the same data can return
MERGED=<merge commit from the run summary>
git fetch origin main
git switch -c "revert-data-${MERGED:0:7}" origin/main
git revert --no-edit "$MERGED"
git push -u origin HEAD
gh pr create --base main --fill
```

Wait for CI and merge that PR yourself; your merge deploys normally. Check that
`curl -s https://doseg.hr/api/health` reports the new commit, and that
`git diff <previous published commit> origin/main -- data public` is empty if no other
data has landed since.

The deploy also moves routing back to the older feed, if it was used in the last 90 days
and is not about to run out. The health watchdog reports after 24 hours that a newer
feed is waiting, until corrected data is published. Afterwards run
`gh variable set DATA_AUTO_PUBLISH --body on`.
