"""Judge the isochrone health the watchdog probed. It only alerts: container
health, deploys and timetable publishing never read the live-data fields."""

import json
import os
import sys

STALE = 3600
STARTUP = 600


def live_data(health, zet):
    """A fetch counts even when it carries no trips, so quiet nights stay quiet."""
    stale, up = health["gtfsRt"]["staleSec"], health.get("upSec")
    if stale is None:
        if up is not None and up <= STARTUP:
            return None
        since = f"since isochrone started {up // 60} min ago" if up is not None else "since isochrone started"
    elif stale > STALE:
        since = f"for {stale // 60} min"
    else:
        return None
    cause = ("ZET answers the server, so the refresh loop is probably wedged; restart isochrone" if zet == "0" else
             f"ZET's live feed cannot be fetched from the server (curl {zet}); restarting will not help")
    return f"no live vehicle data fetched {since}: {cause}"


def problems(health, zet):
    feed = health["feed"]
    found = []
    if health["status"] != "ok":
        found.append(f"status={health['status']}")
    if feed["fallback"]:
        found.append("isochrone is on the walk-only stale-feed fallback")
    if (feed["runwayDays"] or 0) < 14:
        found.append(f"feed runway {feed['runwayDays']}d < 14d, so refreshes are probably failing")
    live = live_data(health, zet)
    return found + [live] if live else found


if __name__ == "__main__":
    lines = dict(line.split(" ", 1) for line in os.environ["PROBE"].splitlines()
                 if line.startswith(("HEALTH ", "ZET_RT ")))
    found = "; ".join(problems(json.loads(lines["HEALTH"]), lines["ZET_RT"].strip()))
    if found:
        with open(os.environ["GITHUB_OUTPUT"], "a") as out:
            print(f"problems={found}", file=out)
        sys.exit(f"::error::{found}")
    print("watchdog: all green")
