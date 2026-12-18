"""Validate tram and bus coverage independently of OTP's combined rail calendar."""

import csv
from datetime import datetime, timedelta
import io
import os
import sys
from zipfile import ZipFile
from zoneinfo import ZoneInfo


WEEK = "monday tuesday wednesday thursday friday saturday sunday".split()
DAY = timedelta(days=1)


def date(value):
    return datetime.strptime(value, "%Y%m%d").date()


def coverage(path, today):
    with ZipFile(path) as archive:
        def rows(name):
            with archive.open(name) as source:
                yield from csv.DictReader(io.TextIOWrapper(source, "utf-8-sig"))

        routes = {row["route_id"] for row in rows("routes.txt") if row["route_type"] in ("0", "3")}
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

    days = set().union(*active.values())
    if today not in days:
        sys.exit(f"::error::No ZET tram or bus service on {today}")
    last = today
    while last + DAY in days:
        last += DAY
    return last, trips


if __name__ == "__main__":
    today = datetime.now(ZoneInfo("Europe/Zagreb")).date()
    last, trips = coverage(sys.argv[1], today)
    runway = (last - today).days
    print(f"ZET service through {last}, runway {runway}d, {trips} trips")
    if runway < int(os.environ.get("MIN_RUNWAY_DAYS", "14")):
        if "--watch" in sys.argv:
            sys.exit(f"::error::Only {runway} days of ZET service left")
        print(f"::warning::Only {runway} days of ZET service left")
    if "GITHUB_OUTPUT" in os.environ:
        with open(os.environ["GITHUB_OUTPUT"], "a") as output:
            print(f"last_date={last}\ntrips={trips}", file=output)
