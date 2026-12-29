#!/usr/bin/env python3
"""Compare the departures our pages hold with ZET's raw feed, read here a second time without OTP.

    python3 scripts/check_departures.py [zet.zip]

Line pages: at every stop, in every direction and on every date, each trip that goes on to another stop has to be
there, with its minute, its next stop and its last stop, and nothing else. Stop pages: the first and last departure
of an ordinary weekday. regen-data-gate.py runs this on new data before it is published."""

import csv
import io
import json
import math
import re
import sys
from collections import Counter, defaultdict
from datetime import date, timedelta
from itertools import accumulate
from zipfile import ZipFile

from zet_service import service_days

KM_PER_DEGREE = 111.195
# A stop's day runs from 3:00 to 3:00, however the feed writes a night trip: 24:30, or 0:30 on the next service day.
DAY, DAY_START = 24 * 60, 3 * 60
# Share of stop pages whose first or last departure may differ: which platforms make up a stop is a judgement.
MAX_STOP_DRIFT = 0.01


def read_trips(path):
    """(line, direction, service, [(stop name, minute, stop_id)]) of every tram and bus trip, and the stops."""
    with ZipFile(path) as archive:
        def rows(name):
            return csv.DictReader(io.TextIOWrapper(archive.open(name), "utf-8-sig"))

        lines = {r["route_id"]: r["route_short_name"] for r in rows("routes.txt") if r["route_type"] in ("0", "3")}
        stops = {r["stop_id"]: r for r in rows("stops.txt")}
        trips = {r["trip_id"]: r for r in rows("trips.txt") if r["route_id"] in lines}
        calls = defaultdict(list)
        for r in rows("stop_times.txt"):
            if r["trip_id"] in trips:
                hours, minutes, _ = r["departure_time"].split(":")
                calls[r["trip_id"]].append((int(r["stop_sequence"]), int(hours) * 60 + int(minutes), r["stop_id"]))
    out = []
    for trip, visits in calls.items():
        row = trips[trip]
        out.append((lines[row["route_id"]], int(row["direction_id"]), row["service_id"],
                    [(stops[stop]["stop_name"], minute, stop) for _, minute, stop in sorted(visits)]))
    return out, stops


def boardings(calls):
    """(position, next stop) where a trip can be boarded: two platforms of one stop in a row are one call."""
    for i, name in enumerate(calls):
        onward = next((later for later in calls[i:] if later != name), None)
        if onward is not None and (i == 0 or calls[i - 1] != name):
            yield i, onward


def packed_departures(times):
    """Departures of each packed table (transit/src/line_pages.rs, StopTimes)."""
    names = times["stops"]
    patterns = []
    for packed in times["patterns"]:
        direction, stops = packed.split(":")
        patterns.append((int(direction), [names[int(stop)] for stop in stops.split()]))
    runs = []
    for packed in times["runs"]:
        pattern, gaps = packed.split(":")
        runs.append((*patterns[int(pattern)], [0, *accumulate(map(int, gaps.split()))]))
    for packed in times["tables"]:
        table = Counter()
        for entry in filter(None, packed.split(";")):
            run, gaps = entry.split(":")
            direction, calls, offsets = runs[int(run)]
            for start in accumulate(map(int, gaps.split())):
                for i, onward in boardings(calls):
                    table[direction, calls[i], onward, calls[-1], start + offsets[i]] += 1
        yield table


def check_lines(trips, days, load):
    """Problems on line pages, and how many (stop, direction, date) were compared."""
    feed = defaultdict(lambda: defaultdict(Counter))
    for line, direction, service, visits in trips:
        calls = [name for name, _, _ in visits]
        for i, onward in boardings(calls):
            feed[line][service][direction, calls[i], onward, calls[-1], visits[i][1]] += 1
    first = min(days)
    problems, compared = [], 0
    pages = {line["broj"] for line in load("data/linije/index.json")["lines"]}
    for line in sorted(feed.keys() - pages):
        problems.append(f"line {line} has no page")
    for line in sorted(pages):
        times = load(f"data/linije/{line}.json")["stopTimes"]
        tables = list(packed_departures(times))
        seen = {}
        for n, digit in enumerate(times["days"]):
            day = first + timedelta(days=n)
            key = digit, days.get(day, frozenset())
            if key not in seen:
                expected = sum((feed[line][service] for service in key[1]), Counter())
                table = tables[int(digit, 36)]
                seen[key] = len({(d, stop) for d, stop, *_ in expected | table})
                for kind, wrong in (("missing", expected - table), ("not in the feed", table - expected)):
                    for (direction, stop, onward, _, minute), _ in sorted(wrong.items())[:3]:
                        problems.append(f"line {line}, {stop} towards {onward} (direction {direction}), {day}: "
                                        f"{minute // 60}:{minute % 60:02} is {kind}")
            compared += seen[key]
    return problems, compared


def slug(name):
    return re.sub("[^a-z0-9]+", "-", name.lower().translate(str.maketrans("čćšžđ", "ccszd"))).strip("-")


def check_stops(trips, stops, days, load):
    """Stop pages whose first or last departure is not the feed's, each platform counted at the nearest page of its
    name, and how many pages there are."""
    index = load("data/stanice/index.json")
    services = days[date.fromisoformat(index["serviceDates"]["radniDan"])]
    pages = defaultdict(list)
    for stop in index["stops"]:
        pages[slug(stop["name"])].append(load(f"data/stanice/{stop['slug']}.json"))
    calls = defaultdict(list)
    for line, _, service, visits in trips:
        if service in services:
            names = [name for name, _, _ in visits]
            for i, (name, minute, stop) in enumerate(visits):
                if any(later != name for later in names[i:]):
                    calls[stop].append((minute, line))
    found = defaultdict(list)
    for stop, departures in calls.items():
        lat, lon = float(stops[stop]["stop_lat"]), float(stops[stop]["stop_lon"])
        nearest = min(pages[slug(stops[stop]["stop_name"])], default=None, key=lambda page: math.hypot(
            page["lat"] - lat, (page["lon"] - lon) * math.cos(math.radians(lat))) * KM_PER_DEGREE)
        if nearest:
            found[nearest["slug"]] += departures
    problems = []
    for page in (page for same in pages.values() for page in same):
        day_lines = {line["broj"] for line in page["lines"] if not line["isNight"]}
        minutes = [m + DAY if m < DAY_START else m for m, line in found[page["slug"]] if line in day_lines]
        minutes = [m for m in minutes if m < DAY + DAY_START] or minutes or [0]
        real = [f"{m // 60 % 24}:{m % 60:02}" for m in (min(minutes), max(minutes))]
        shown = [page["firstDeparture"], page["lastDeparture"]]
        if shown != real:
            problems.append(f"stop {page['slug']}: page says {' to '.join(shown)}, the feed {' to '.join(real)}")
    return problems, len(index["stops"])


def load_json(path):
    with open(path, encoding="utf-8") as file:
        return json.load(file)


def check(path="data/gtfs/zet.zip", load=load_json):
    """Problems that must stop a publication, those worth a look, and a summary."""
    days = service_days(path)
    trips, stops = read_trips(path)
    lines, compared = check_lines(trips, days, load)
    pages, count = check_stops(trips, stops, days, load)
    too_many = len(pages) > count * MAX_STOP_DRIFT
    return (lines + pages if too_many else lines), ([] if too_many else pages), (
        f"departures compared with the raw feed: {compared} stop, direction and date combinations on line pages, "
        f"{len(lines)} differences; first and last on {count} stop pages, {len(pages)} differences")


if __name__ == "__main__":
    fatal, minor, summary = check(*sys.argv[1:2])
    print("\n".join([*fatal[:20], *minor, summary]))
    sys.exit(bool(fatal or minor))
