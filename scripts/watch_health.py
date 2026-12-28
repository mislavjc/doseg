"""Judge the isochrone health the watchdog probed. It only alerts: container
health, deploys and timetable publishing never read the live-data fields."""

import json
import os
import sys
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

STALE = 3600
STARTUP = 600


def live_data(health, zet, relay):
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
    working = "ZET" if zet == "0" else "the relay" if relay == "0" else None
    cause = (f"{working} answers the server, so the refresh loop is probably wedged; restart isochrone" if working else
             f"neither ZET (curl {zet}) nor the relay (curl {relay}) can be fetched from the server; "
             "restarting will not help")
    return f"no live vehicle data fetched {since}: {cause}"


def problems(health, zet, relay):
    feed = health["feed"]
    found = []
    # The daily refresh moves the service day around midday, so yesterday's is normal until then.
    today = datetime.now(ZoneInfo("Europe/Zagreb")).date()
    if date.fromisoformat(feed["serviceDate"]) < today - timedelta(days=1):
        found.append(f"routing still uses the timetable of {feed['serviceDate']}, so the daily refresh is not running")
    if health["status"] != "ok":
        found.append(f"status={health['status']}")
    if feed["fallback"]:
        found.append("isochrone is on the walk-only stale-feed fallback")
    if (feed["runwayDays"] or 0) < 14:
        found.append(f"feed runway {feed['runwayDays']}d < 14d, so refreshes are probably failing")
    live = live_data(health, zet, relay)
    return found + [live] if live else found


if __name__ == "__main__":
    lines = dict(line.split(" ", 1) for line in os.environ["PROBE"].splitlines()
                 if line.startswith(("HEALTH ", "ZET_RT ", "RELAY ")))
    health = json.loads(lines["HEALTH"])
    if health["gtfsRt"].get("source") == "relay":
        print("::warning::Live vehicle data is coming through the relay (workers/zet-relay). "
              f"Direct from ZET: curl {lines['ZET_RT']}")
    found = "; ".join(problems(health, lines["ZET_RT"].strip(), lines["RELAY"].strip()))
    if found:
        with open(os.environ["GITHUB_OUTPUT"], "a") as out:
            print(f"problems={found}", file=out)
        sys.exit(f"::error::{found}")
    print("watchdog: all green")
