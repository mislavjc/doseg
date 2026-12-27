# Publishing timetable data

`update-data.yml` merges its own data PR and deploys it. Code PRs are always
merged by hand.

## Off switch

```sh
gh variable set DATA_AUTO_PUBLISH --body off
```

Unset or `on` publishes; any other value leaves data PRs open for a manual merge.
A run already in progress keeps the value it started with, so cancel that run too.
Converting a data PR to draft holds that one PR.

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
  the public site is healthy. The merge is pinned to the head SHA.

- It does not lose too much compared with main's committed data (below).

Otherwise the PR stays open, the run fails and the "GTFS refresh needs attention"
issue gets a comment. A later run does not pick up a PR left behind by an earlier
one: it fails again until someone merges the PR, or closes it and deletes its
branch so the next weekday run regenerates it.

GitHub starts no `push` workflows for a merge made with `GITHUB_TOKEN`, so the run
dispatches `deploy.yml` and `ci.yml` on main itself. It then waits up to 25 minutes
for `https://doseg.hr/api/health` to report the merge commit, or a newer main commit
that contains it, and alerts if it does not.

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

This reverts pages only. Live routing keeps the newer feed, so the health watchdog
reports a mismatch after 24 hours until corrected data is published. Afterwards run
`gh variable set DATA_AUTO_PUBLISH --body on`.
