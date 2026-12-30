"""Keep one review per distinct schedule and verify publication independently."""

import hashlib
import json
import os
import subprocess
import sys
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

ZAGREB = ZoneInfo("Europe/Zagreb")


def gh(*args):
    return subprocess.check_output(["gh", *args], text=True).strip()


def branch(zet, rail):
    return "gtfs-refresh-" + hashlib.sha256(f"{zet}:{rail}".encode()).hexdigest()[:20]


def committed(name):
    return Path("data/gtfs", name).read_text()


def rail_content(archive, read=committed):
    rows = read("hzpp-content.sha256").splitlines()
    return dict(row.split() for row in rows)[archive]


def main_feeds(read=committed):
    sums = read("checksums.sha256").splitlines()
    return (next(row.split()[0] for row in sums if row.endswith("  zet.zip")),
            rail_content(next(row.split()[0] for row in sums if row.endswith("  hzpp-zagreb.zip")), read))


def reviews(head):
    prs = json.loads(gh("pr", "list", "--base", "main", "--limit", "100",
                        "--json", "headRefName,headRefOid,url,mergeable,isCrossRepository"))
    for pr in prs:
        if pr["isCrossRepository"]:
            continue
        name = pr["headRefName"]
        if name == head:
            return pr
        if name == "update-gtfs-data" or name.startswith("gtfs-refresh-"):
            print(f"::warning::Different refresh {pr['url']} ({pr['mergeable']}); "
                  "do not merge it in place of this schedule. Review separately.")


def check_ci(pr, attempts=1, dispatch=False):
    if pr["mergeable"] == "CONFLICTING":
        sys.exit(f"::error::Resolve conflicts on {pr['url']} before publication")
    for attempt in range(attempts):
        if attempt:
            time.sleep(10)
        # GITHUB_TOKEN pull requests get a jobless action_required run; only a run
        # that executes jobs on this exact head says anything about it.
        runs = json.loads(gh("run", "list", "--workflow", "ci.yml", "--limit", "20",
                             "--json", "status,conclusion,url,event",
                             "--commit", pr["headRefOid"]))
        started = [run for run in runs if run.get("conclusion") != "action_required"]
        if started:
            run = started[0]
            print(pr["url"], run)
            if run["status"] in ("queued", "in_progress", "requested", "pending"):
                return
            if run["conclusion"] == "success":
                return
            sys.exit(f"::error::CI failed on {pr['url']}: {run}")
        if dispatch and not attempt:
            try:
                gh("workflow", "run", "ci.yml", "--ref", pr["headRefName"])
            except subprocess.CalledProcessError:
                sys.exit(f"::error::Could not dispatch CI on {pr['url']}. A branch cut before ci.yml "
                         "accepted workflow_dispatch still needs its run approved in Actions.")
    sys.exit(f"::error::CI blocked or missing on {pr['url']} at {pr['headRefOid']}. "
             "Run CI on that head before merging.")


def output(**values):
    with open(os.environ["GITHUB_OUTPUT"], "a") as out:
        for name, value in values.items():
            print(f"{name}={value}", file=out)


def select(feeds, defer_until=None, active_trains=0):
    """Pick the feeds to route on. Runs before the sync, so it never asks GitHub."""
    if defer_until:
        zet, rail = main_feeds()
        if feeds[1] != rail and active_trains <= 0:
            sys.exit("::error::Future ZET: changed rail requires HŽPP service in Zagreb today")
        print(f"Deferring {feeds[0]} until {defer_until}; retaining ZET {zet} subject to server validation")
        feeds = (zet, feeds[1])
    output(zet_sha=feeds[0])
    return feeds


def plan(feeds, defer_until=None, active_trains=0):
    feeds = select(feeds, defer_until, active_trains)
    head = branch(*feeds)
    changed = feeds != main_feeds()
    pr = reviews(head) if changed else None
    if pr:
        check_ci(pr, attempts=7, dispatch=True)
    regenerate = changed and not pr
    if regenerate:
        refs = subprocess.check_output(["git", "ls-remote", "--heads", "origin", head])
        if refs:
            sys.exit(f"::error::{head} already exists without an open review. "
                     "Inspect the branch and any closed PR before retrying.")
    print(f"Schedule changed: {changed}; regenerate: {regenerate}; branch: {head}")
    output(branch=head, regenerate=str(regenerate).lower(), pending=str(bool(pr)).lower())


def publish(head, date, last, trips, defer_until=None, active_trains=None):
    pr = reviews(head)
    if not pr:
        summary = (f"HŽPP refresh: {active_trains} active trains in the Zagreb area. "
                   f"Kept the verified ZET feed from main; next ZET schedule starts {defer_until}."
                   if defer_until else f"ZET through {last}, {trips} trips.")
        url = gh("pr", "create", "--base", "main", "--head", head,
                 "--title", f"Refresh transit data ({date})",
                 "--body", f"{summary} Validated with regen-data-gate.py. "
                 "While DATA_AUTO_PUBLISH is on, the run that opened this merges it once CI passes. "
                 f"Otherwise review {head} and confirm CI passes before merging to deploy. "
                 "Older schedule PRs are not substitutes.")
        print(url)
        pr = reviews(head)
    if not pr:
        sys.exit(f"::error::No open PR found for pushed branch {head}")
    check_ci(pr, attempts=7, dispatch=True)


def check_routing(live, selected, deployed):
    """Deploys move routing together with the pages, so once both are published they must agree."""
    if selected == main_feeds() == deployed != live:
        sys.exit(f"::error::Pages of {deployed} are published but routing serves {live}. Rerun Deploy.")


def publication_start(mtime):
    day = datetime.fromtimestamp(mtime, ZAGREB).date()
    if day.weekday() < 5:
        return mtime
    monday = day + timedelta(days=7 - day.weekday())
    return datetime(monday.year, monday.month, monday.day, 3, 23, tzinfo=timezone.utc).timestamp()


def watch(live, deployed, mtimes):
    main = main_feeds()
    if live == main == deployed:
        print("GTFS: live graph inputs match main and deployed pages")
        return
    now = time.time()
    ages = [now - (publication_start(mtimes[i]) if main[i] == deployed[i] else mtimes[i])
            for i in range(2)
            if live[i] != main[i] or live[i] != deployed[i]]
    print(f"GTFS mismatch: live={live} main={main} deployed={deployed}")
    if max(ages) >= 24 * 3600:
        sys.exit("::error::Graph and published GTFS differ after 24h. Check refresh PR and deploy.")
    pr = reviews(branch(*live))
    if pr:
        check_ci(pr)
    elif max(ages) < 0:
        print("::warning::Live weekend schedule pending weekday page generation at Monday's refresh")
    elif live != main and max(ages) >= 2 * 3600:
        sys.exit("::error::Live GTFS has no open refresh PR after 2h. Inspect update-data logs.")


if __name__ == "__main__":
    command, *args = sys.argv[1:]
    if command in ("select", "plan"):
        step = select if command == "select" else plan
        step(tuple(args), os.environ.get("DEFER_UNTIL"), int(os.environ.get("ACTIVE_TRAINS", "0")))
    elif command == "publish":
        publish(*args, defer_until=os.environ.get("DEFER_UNTIL"), active_trains=os.environ.get("ACTIVE_TRAINS"))
    elif command == "feeds":
        print(*main_feeds(lambda name: subprocess.check_output(
            ["git", "show", f"{args[0]}:data/gtfs/{name}"], text=True)))
    elif command == "service":
        health = json.load(sys.stdin)
        feed = health["feed"]
        if (health["status"] != "ok" or feed["fallback"] is not False
                or feed["serviceDate"] != datetime.now(ZAGREB).date().isoformat()):
            sys.exit("Unhealthy, degraded or stale isochrone service day")
    elif command == "watch":
        rows = {row.split()[0]: row.split()[1:] for row in os.environ["PROBE"].splitlines()
                if row.startswith(("GTFS ", "ROUTING "))}
        zet, rail, page_zet, page_rail, ztime, rtime = rows["GTFS"]
        deployed = (page_zet, rail_content(page_rail))
        watch((zet, rail), deployed, (int(ztime), int(rtime)))
        check_routing(tuple(rows["ROUTING"]), (zet, rail), deployed)
    else:
        sys.exit("Unknown command")
