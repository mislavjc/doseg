---
name: verify-timetable-update
description: Model-check and test the automatic timetable update, from fetching ZET's feed to the deploy. Use before pushing any change to update-data.yml, deploy.yml, refresh-gtfs.sh, regen-data.sh, publish_data.py, gtfs_roll.py, zet_service.py or fetch_zet.py, or when a refresh went wrong and you need to know which order of events allows it.
---

# Verify the timetable update

The update runs through a scheduled workflow, a server that other jobs also
change, a bot PR, a push to main and a deploy. Bugs here come from the order of
events: a merge in the last second, a cancelled deploy, a rebuild cut off
halfway. Tests check the orders someone thought of; the model tries all of them.

## Run

```sh
bun run verify:update                                                 # the model, about 40 s
python3 -m unittest discover -s scripts -p 'test_update_path.py'      # the real scripts, about 25 s
python3 -m unittest discover -s scripts -p 'test_publish_data.py'
python3 -m unittest discover -s scripts -p 'test_gtfs_roll.py'
```

You need both. The model does not read the scripts: deleting a safeguard from a
script fails only the tests, and a new order of steps fails only the model.
The tests run in CI. The model does not, because `tla` is young and a failure in
the tool would hold back a timetable.

`verify:update` prints one line per check. Exit code 0 means all of these:

- `PASS every rule holds`: no order of steps in the model breaks a rule.
- `PASS without "<safeguard>", <rule>`: with that safeguard removed, that rule
  breaks, so the rule can fail. The line below is the shortest way there.

For the state after every step, run
`bunx tla .claude/skills/verify-timetable-update/model.tla.ts -difftrace`. If the
pstack `/statechart` skill is installed, read the result with it.

## Rules

| Rule in model.tla.ts | In plain words | Safeguard in the code | Test on the real code |
| --- | --- | --- | --- |
| refusedPagesNeverLive | Pages that failed a check are never where the live site reads or builds from | separate checkout in regen-data.sh, `git clean` in deploy.yml | RegenTests, DeployTests |
| mergedIsWhatWasChecked | The bot puts on main exactly the commit that passed | fast-forward push in publish_data.py | test_main_moving_after_the_last_check |
| neverOlder | An older timetable never replaces a newer one | `--replaces` in refresh-gtfs.sh; two refresh PRs conflict in checksums.sha256 | test_an_older_or_unnumbered_feed, test_an_older_refresh_cannot_merge |
| pagesComeFromTheirFeed | All pages of one refresh come from the feed they are recorded as | second OTP on stored feeds in regen-data.sh | test_the_live_folder_never_sees, test_the_gate_reads_the_feed |
| pagesMatchRouting | Pages and routing come from the same feed once a deploy ends, unless routing had to move on alone | `--activate` in deploy.yml, for the new commit and for a rollback | test_routing_moves_with_the_pages, test_routing_keeps_its_feeds |
| routingIsNeverLeftToRunOut | A held PR never leaves routing on a feed that runs out, and no deploy moves it onto one | `--running-out` in refresh-gtfs.sh | test_a_held_refresh_never_lets_routing_run_past |
| routingMatchesDisk | Routing serves the feed on disk, or the server knows it may not | `data/gtfs/applying` in refresh-gtfs.sh | test_a_rebuild_cut_off_midway |
| rollbackIsHealthy | A failed deploy goes back to a commit that was healthy | `refs/deployed/healthy` in deploy.yml | test_a_failed_deploy_returns |
| offSwitchHolds | Nothing is published if the switch was off at the run's last look | `stopped()` in publish_data.py | test_a_stop_issue_opened |
| failuresAlert | A failed or cancelled run always reaches the alert step | `failure() \|\| cancelled()` in update-data.yml | WorkflowTests |

The alert before a timetable runs out is a calculation, not an order of events:
RunwayTests runs the real watchdog check for 0 to 39 days left.

## When pages and routing may differ

`pagesMatchRouting` allows exactly these: a deploy or feed switch under way, an
interrupted one that `data/gtfs/applying` marks, routing that moved on alone because
its feed was running out or a person ran `--download`, and pages whose feed is about
to run out. Anything else is a bug.

## Bounds and what is left out

Three timetables, two update runs, one code merge, any number of deploys and
cancellations. Not modelled: the train feed as a separate file (the tests cover
it), future-dated feeds, weekends, two changes to the workflows themselves, GitHub
not starting a scheduled run, the minute or so between OTP and the app in one deploy, the server losing power, and whether the timetable
is right. One model step is one step under the lock, one GitHub request, or one
`mv` with its marker. `lastLook` reads main and the stop issue together; in the
code they are two requests, a moment before the push.

## When something fails

1. Follow the printed steps in the code. Each action's comment names its code.
2. If the code allows that order, it is a bug: write the test in
   `scripts/test_update_path.py` first, see it fail, then fix the script.
3. If the code cannot do a step, the model is wrong: correct that action and say in
   the commit which line rules it out. Never loosen a rule to pass.
4. A new safeguard needs an entry in `SAFEGUARDS` in check.ts and a `without` branch
   in the model, so that you see it matter.

## In step with the code

The model was last confirmed against commit `fdeab45b`. See what changed since:

```sh
git diff fdeab45b -- .github/workflows/update-data.yml .github/workflows/deploy.yml \
  scripts/refresh-gtfs.sh scripts/regen-data.sh scripts/publish_data.py \
  scripts/gtfs_roll.py scripts/zet_service.py scripts/fetch_zet.py
```

Move the commit forward only after reading that diff against the model.
