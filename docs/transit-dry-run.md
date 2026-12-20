# Transit publication dry run · 19–25 December 2026

This is a **decision report**, not a publisher. It never dispatches a refresh,
approves a check, writes a branch, merges, deploys, or rolls back. It does not
change the two existing scheduled jobs. No server key is needed.

## Running the week

- Dec 19 is a local observation. After separate approval and merge, the new
  workflow observes main at 13:37 UTC Dec 20–25. The check on PRs runs offline
  simulations only. The UTC year guard prevents future annual observations.
  Disable the new workflow to stop early; remove it after the trial. There is
  no manual dispatch trigger. Merging anything to main still triggers the
  repository's normal deploy; this is **not** required to run the trial.
- Independently of Actions, check at 18:00 UTC each day from a trusted copy of
  these scripts with Python 3.11+, `curl`, Git and an authenticated `gh`:

  ```sh
  git fetch origin main
  python3 scripts/shadow_transit.py "$HOME/transit-week" --audit
  ```

  This lists scheduled refresh, watchdog and shadow runs by creation date,
  ignoring manual reruns from earlier days. A failure, missing run or unknown
  workflow exits nonzero. A shadow workflow not yet on main is expected to
  be unavailable. Check the day's artifact, not just a green job. If absent,
  record the gap and make the day's local observation **before Zagreb midnight**:

  ```sh
  python3 scripts/shadow_transit.py "$HOME/transit-week"
  ```

  Keep one dated JSON per day together in this private folder. For an Actions
  observation download its `transit-YYYY-MM-DD-ATTEMPT` artifact into the same
  folder instead. Artifacts expire in 30 days. Each run summarizes accessible
  prior observations; Actions cannot see local-only records. Use the combined
  folder for the final count, not seven passes of a simulation. Don't backdate
  observations, overwrite an earlier day with simulations or count missing
  days as successful. If the final run was on Actions, inspect all records with
  `jq -s 'sort_by(.at) | map({at,decision,reasons,discrepancies,wouldRollback,lastKnownGood})' "$HOME/transit-week"/*.json`.

## Reading an observation

`hold` includes failed or stale scheduled jobs, uncertain evidence, discrepancies
and not-yet-effective ZET (including when only rail is eligible). The observer
compares a staged future archive with latest and checks ordered scheduled calls
offline, not a second OTP deployment. It samples 8, 35, 269 and Glavni–Sesvete,
counts tram/bus/train trips separately and checks the next Monday for weekend
activation. The train count in the filtered archive can include related trips
outside the Zagreb radius; the filter separately reports actual local trains.

`no changes` requires matching official, main, deployed and graph inputs,
successful main CI and live probes. Only this decision establishes a last
known good commit **and** schedule pair. `would publish` instead requires a
fresh same-day weekday generated review (excluding Christmas), matching graph
and candidate manifests, a successful matching generation log, the expected
bot, current parent, regular generated files only, page counts, dates, modes,
and all six CI jobs plus green check/status contexts at that exact head. New
workflows, renamed gates, deletions or delayed reviews may require manual review.
No candidate code runs. The generation job's existing reach and hero gate is
reused, not rerun on production.

`wouldRollback: true` flags an observed planner/page or service-day regression
for investigation, not proof of a bad deployment. The public planner returns
one itinerary, not every running trip; rail has no standalone line page.
Graph hashes are disk evidence, not in-memory attestations. A null rollback
signal or target means unknown. Never roll back to an unverified revision.

Offline failure examples (missing train, mode change, blocked CI, stale runs):
`python3 -m unittest discover -s scripts -p 'test_shadow_*.py' -v`.
