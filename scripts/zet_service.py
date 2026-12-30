"""Validate tram and bus coverage independently of OTP's combined rail calendar."""

import argparse
import csv
from datetime import datetime, timedelta
import io
import os
import sys
from zipfile import BadZipFile, ZipFile
from zoneinfo import ZoneInfo


WEEK = "monday tuesday wednesday thursday friday saturday sunday".split()
DAY = timedelta(days=1)


def date(value):
    return datetime.strptime(value, "%Y%m%d").date()


def service_days(path):
    """Tram and bus services running on each date."""
    active, _, _ = calendar(path)
    days = {}
    for service, dates in active.items():
        for day in dates:
            days.setdefault(day, set()).add(service)
    return {day: frozenset(services) for day, services in days.items()}


def schedule(path, kinds=("0", "3")):
    active, trips, start = calendar(path, kinds)
    return set().union(*active.values()), trips, start


def calendar(path, kinds=("0", "3")):
    with ZipFile(path) as archive:
        def rows(name):
            with archive.open(name) as source:
                yield from csv.DictReader(io.TextIOWrapper(source, "utf-8-sig"))

        routes = {row["route_id"] for row in rows("routes.txt") if row["route_type"] in kinds}
        services = set()
        trips = 0
        for trip in rows("trips.txt"):
            trips += 1
            if trip["route_id"] in routes:
                services.add(trip["service_id"])

        active = {service: set() for service in services}
        if "calendar.txt" in archive.namelist():
            for row in rows("calendar.txt"):
                service = row["service_id"]
                if service not in active or not any(row[d] == "1" for d in WEEK):
                    continue
                day, end = date(row["start_date"]), date(row["end_date"])
                while day <= end:
                    if row[WEEK[day.weekday()]] == "1":
                        active[service].add(day)
                    day += DAY
        if "calendar_dates.txt" in archive.namelist():
            for row in rows("calendar_dates.txt"):
                service = row["service_id"]
                if service in active:
                    dates = active[service]
                    if row["exception_type"] == "1":
                        dates.add(date(row["date"]))
                    elif row["exception_type"] == "2":
                        dates.discard(date(row["date"]))

        start = None
        if "feed_info.txt" in archive.namelist():
            value = next(rows("feed_info.txt")).get("feed_start_date")
            if value:
                start = date(value)
    return active, trips, start


def handoff(path, today, allow_future=False):
    days, trips, declared = schedule(path)
    first = today
    if allow_future and declared and declared > today and days and min(days) == declared:
        first = declared
    elif declared and declared > today:
        sys.exit(f"::error::ZET feed not valid until {declared}")
    if first not in days:
        sys.exit(f"::error::No ZET tram or bus service on {today}")
    last = first
    while last + DAY in days:
        last += DAY
    return first, last, trips


def coverage(path, today, until=None):
    first, last, trips = handoff(path, today)
    if until and (until <= first or last + DAY < until):
        sys.exit(f"::error::Cannot bridge ZET service from {today} through handoff on {until}")
    return last, trips


def running_out(path, today):
    """No service on one of the next three days, counting today, or no readable calendar. The refresh
    runs daily, so this leaves two more runs before the last day of service has passed."""
    try:
        days, _, _ = schedule(path, ("0", "2", "3"))
    except (BadZipFile, KeyError, OSError, ValueError):
        return True
    return any(today + n * DAY not in days for n in range(3))


def version(path):
    """ZET numbers its timetables ("000400"); None when the feed has no such number."""
    with ZipFile(path) as archive:
        if "feed_info.txt" not in archive.namelist():
            return None
        with archive.open("feed_info.txt") as source:
            value = next(csv.DictReader(io.TextIOWrapper(source, "utf-8-sig")), {}).get("feed_version") or ""
    return int(value) if value.strip().isdecimal() else None


def replaces(new, old):
    """Refuse a feed older than the one it would replace. A person can overrule with ALLOW_OLDER_FEED=1."""
    ours, theirs = version(old), version(new)
    if os.environ.get("ALLOW_OLDER_FEED") == "1" or ours is None:
        return
    if theirs is None:
        sys.exit(f"::error::The new ZET feed has no version number, so it may be older than {ours}")
    if theirs < ours:
        sys.exit(f"::error::ZET feed {theirs} is older than {ours}, which is already in use")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("path")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--until", type=date)
    mode.add_argument("--candidate", action="store_true")
    mode.add_argument("--watch", action="store_true")
    mode.add_argument("--replaces")
    mode.add_argument("--running-out", action="store_true", help="exit 0 when it is")
    args = parser.parse_args()
    if args.replaces:
        replaces(args.path, args.replaces)
        sys.exit()
    today = datetime.now(ZoneInfo("Europe/Zagreb")).date()
    if args.running_out:
        sys.exit(not running_out(args.path, today))
    if args.until:
        last, trips = coverage(args.path, today, args.until)
        first = today
    else:
        first, last, trips = handoff(args.path, today, args.candidate)
    runway = (last - first).days
    if first > today:
        print(f"::notice::Staging future ZET feed until {first}; retain verified active ZET for rail updates.")
    print(f"ZET service through {last}, runway {runway}d, {trips} trips")
    if runway < int(os.environ.get("MIN_RUNWAY_DAYS", "14")):
        if args.watch:
            sys.exit(f"::error::Only {runway} days of ZET service left")
        print(f"::warning::Only {runway} days of ZET service left")
    if "GITHUB_OUTPUT" in os.environ:
        with open(os.environ["GITHUB_OUTPUT"], "a") as output:
            if first > today:
                print(f"defer_until={first:%Y%m%d}", file=output)
            print(f"last_date={last}\ntrips={trips}", file=output)
