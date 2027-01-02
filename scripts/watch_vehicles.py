"""Compare what we show riders with what ZET's vehicles did, and keep one GitHub
issue with a line per mismatch. Nothing here changes a page.

What the live data can prove, measured on 155 lines from Oct 30 to Dec 28 2026:
a vehicle seen moving along a line's stops is running. A line without vehicles
may still run: single buses drop out of ZET's data for hours or a day, and some
lines (150, 237, 268) do so again and again. So a line counts as dark only when
it stayed dark much longer than such gaps last and was seen reliably before, and
the issue asks a person to check ZET; it never says the line does not run.
"""

import argparse
import csv
import io
import json
import math
import os
import subprocess
import sys
import time
import urllib.error
import urllib.request
from collections import Counter, defaultdict
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import NamedTuple
from zipfile import ZipFile
from zoneinfo import ZoneInfo

from zet_service import calendar

ZAGREB = ZoneInfo("Europe/Zagreb")
SITE = "https://doseg.hr"
LIST = Path(__file__).resolve().parent.parent / "lib" / "suspensions.json"
ROUTE_LINES = LIST.with_name("route-lines.json")
TITLE = "Live vehicles do not match the timetable"

HOUR = 3600
SLOT = 1800
SNAPSHOT = 300
# ZET sends delays of many hours for a bus logged on to the wrong trip.
PLAUSIBLE_DELAY = 1800
# A line is dark after this many hours without a moving vehicle, half as many
# when at least MANY_VEHICLES were due, and MIN_SLOTS half-hours with a departure.
LONG, SHORT = 48, 24
MANY_VEHICLES = 4
MIN_SLOTS = {LONG: 24, SHORT: 14}
# How far back we read, so a line that rests at weekends stays on the list.
WINDOW = 96
# A split line shows as buses stuck on one trip with ever longer delays.
FEW_MOVING, MANY_STUCK = 0.3, 0.3
# A vehicle this far from every route of its line is somewhere else; ZET's
# positions are within 6 m of the route three times in four.
ASTRAY, NEAR = 200, 150
SAME_PLACE = 500
# ZET's route line counts as unchanged within this distance.
SAME_LINE = 25
MIN_ASTRAY_TRIPS, ASTRAY_SHARE = 3, 0.1
# Positions a part of the route should have had before none means something.
MIN_EXPECTED = 20
# ZET often drops a bus one or two stops before the end.
MIN_SECTIONS = 3
# Share of the scheduled trips that should have a position right now.
MIN_LIVE_SHARE, MIN_RUNNING = 0.5, 40
# How reliably a line must have been seen before.
PERIODS, PERIOD_DAYS, BASELINE_SHARE = 2, 28, 0.8
BASELINE_DAYS = PERIODS * PERIOD_DAYS


class Trip(NamedTuple):
    line: str
    direction: str
    block: str
    shape: str
    stops: tuple  # (stop id, seconds after midnight)


class Timetable:
    def __init__(self, path, today):
        days, _, _ = calendar(path)
        self.services = defaultdict(set)
        for service, dates in days.items():
            for day in dates:
                self.services[day].add(service)
        first = min(self.services)
        self.like = {}
        for back in range(-1, BASELINE_DAYS + WINDOW // 24 + 2):
            day = today - timedelta(back)
            self.like[day] = day if day >= first else self.ordinary(day)
        wanted = set().union(*(self.services[day] for day in self.like.values()))
        with ZipFile(path) as archive:
            def rows(name):
                with archive.open(name) as source:
                    yield from csv.DictReader(io.TextIOWrapper(source, "utf-8-sig"))

            self.lines = {row["route_id"] for row in rows("routes.txt") if row["route_type"] in ("0", "3")}
            meta = {row["trip_id"]: row for row in rows("trips.txt")
                    if row["service_id"] in wanted and row["route_id"] in self.lines}
            times = defaultdict(list)
            for row in rows("stop_times.txt"):
                if row["trip_id"] in meta:
                    hours, minutes, seconds = map(int, row["arrival_time"].split(":"))
                    times[row["trip_id"]].append((int(row["stop_sequence"]), row["stop_id"],
                                                  hours * 3600 + minutes * 60 + seconds))
            self.stops = {row["stop_id"]: (row["stop_name"], float(row["stop_lat"]), float(row["stop_lon"]))
                          for row in rows("stops.txt")}
            shapes = defaultdict(list)
            used = {row["shape_id"] for row in meta.values()}
            for row in rows("shapes.txt"):
                if row["shape_id"] in used:
                    shapes[row["shape_id"]].append((int(row["shape_pt_sequence"]), float(row["shape_pt_lat"]),
                                                    float(row["shape_pt_lon"])))
        self.shapes = {name: [point[1:] for point in sorted(points)] for name, points in shapes.items()}
        self.trips = {}
        self.of_service = defaultdict(list)
        self.routes = defaultdict(set)
        for trip, row in meta.items():
            stops = tuple((stop, at) for _, stop, at in sorted(times[trip]))
            if len(stops) > 1:
                self.trips[trip] = Trip(row["route_id"], row["direction_id"], row["block_id"], row["shape_id"], stops)
                self.of_service[row["service_id"]].append(trip)
                self.routes[row["route_id"]].add(row["shape_id"])

    def ordinary(self, day):
        """The timetable days before this feed most likely had: the same weekday's usual one."""
        same = [frozenset(services) for other, services in self.services.items() if other.weekday() == day.weekday()]
        usual = Counter(same).most_common(1)[0][0]
        return next(other for other in sorted(self.services) if self.services[other] == usual)

    def on(self, day):
        """(trip id, departure, arrival) in Unix time."""
        midnight = datetime(day.year, day.month, day.day, tzinfo=ZAGREB).timestamp()
        for service in self.services[self.like[day]]:
            for trip in self.of_service[service]:
                stops = self.trips[trip].stops
                yield trip, midnight + stops[0][1], midnight + stops[-1][1]


def local(at):
    return datetime.fromtimestamp(at, ZAGREB)


def moving(sequence, delay):
    """The next trip of a bus is announced as stop 1 without delay long before it starts."""
    return abs(delay) <= PLAUSIBLE_DELAY and (sequence > 1 or delay != 0)


class Seen:
    """What ZET's live data said about each trip between `start` and `end`."""

    def __init__(self, answers, start, end):
        self.start, self.end = start, end
        self.snapshots = set()
        self.trips = {}
        for answer in answers:
            self.snapshots.update(answer["snapshots"])
            for trip, data in answer["trips"].items():
                known = self.trips.setdefault(trip, {"line": data["routeId"], "passed": [], "positions": []})
                known["passed"] += data["passed"]
                known["positions"] += data["positions"]
        found = Counter(at // SLOT for at in self.snapshots)
        # An outage or restart is a gap in our data, not in ZET's service.
        self.covered = {slot for slot, count in found.items() if count >= SLOT // SNAPSHOT - 2}
        self.moved, self.stuck = defaultdict(set), defaultdict(set)
        for data in self.trips.values():
            for at, sequence, delay in data["passed"]:
                if moving(sequence, delay):
                    self.moved[data["line"]].add(at)
                elif abs(delay) > PLAUSIBLE_DELAY:
                    self.stuck[data["line"]].add(at)


class Finding(NamedTuple):
    line: str
    kind: str
    text: str


def departures(table, start, end):
    """Scheduled trips leaving in the window, as (line, trip, slot, day)."""
    day = local(start).date() - timedelta(1)
    while day <= local(end).date():
        for trip, leaves, _ in table.on(day):
            if start <= leaves < end:
                yield table.trips[trip].line, trip, int(leaves // SLOT), day
        day += timedelta(1)


def share(slots, moved):
    """How many of the half-hours with a departure had the line moving then or in the next one."""
    return sum(slot in moved or slot + 1 in moved for slot in slots) / len(slots)


def dark_lines(table, seen, away):
    """Lines with departures but no moving vehicle, or mostly vehicles stuck on a
    trip: (kind, hours, half-hours judged, trips)."""
    slots, vehicles, trips = defaultdict(set), defaultdict(lambda: defaultdict(set)), defaultdict(list)
    for line, trip, slot, day in departures(table, seen.start, seen.end - HOUR):
        if slot in seen.covered and slot + 1 in seen.covered and not away(line, day):
            slots[line].add(slot)
            vehicles[line][slot].add((day, table.trips[trip].block))
            trips[line].append(slot)
    found = {}
    for line, due in slots.items():
        last = max(seen.moved[line], default=0)
        since = [slot for slot in due if slot > last // SLOT]
        for hours, minimum in MIN_SLOTS.items():
            blocks = set().union(*(vehicles[line][slot] for slot in since if slot * SLOT >= seen.end - hours * HOUR))
            # The first departure missed may come hours after the last vehicle.
            if (last < seen.end - hours * HOUR and len(since) >= minimum
                    and min(since) * SLOT < seen.end - hours * HOUR * 0.7
                    and (hours == LONG or len(blocks) >= MANY_VEHICLES)):
                found[line] = ("none", hours, len(since), sum(slot in since for slot in trips[line]))
                break
        recent = [slot for slot in due if slot * SLOT >= seen.end - LONG * HOUR]
        if line in found or len(recent) < MIN_SLOTS[LONG]:
            continue
        moving_in = Counter(at // SLOT for at in seen.moved[line])
        stuck_in = Counter(at // SLOT for at in seen.stuck[line] - seen.moved[line])
        if (sum(moving_in[slot] > 1 for slot in recent) <= FEW_MOVING * len(recent)
                and sum(stuck_in[slot] > 1 for slot in recent) >= MANY_STUCK * len(recent)):
            found[line] = ("stuck", LONG, len(recent), sum(slot in recent for slot in trips[line]))
    return found


def baseline(table, history, busy, line, now):
    """The line's share on the worst quarter of its days, in the better of the last two
    four-week periods: a line that has been dark for weeks was still reliable before."""
    covered = {at // SLOT for points in busy for at, _ in points}
    moved = {at // SLOT for at, delay in history if delay != 0 and abs(delay) <= PLAUSIBLE_DELAY}
    until = local(now - WINDOW * HOUR).date()
    best = 0
    for period in range(PERIODS):
        shares = []
        for back in range(period * PERIOD_DAYS + 1, (period + 1) * PERIOD_DAYS + 1):
            slots = {int(leaves // SLOT) for trip, leaves, _ in table.on(until - timedelta(back))
                     if table.trips[trip].line == line} & covered
            if len(slots) >= 4:
                shares.append(share(slots, moved))
        if len(shares) >= 4:
            best = max(best, sorted(shares)[len(shares) // 4])
    return best


def listed(text):
    """lib/suspensions.json as one entry per line of a change (fields: lib/changes.ts).
    Changes to every line only swap timetables, which the feed has."""
    return [{**{key: change.get(key) for key in ("first", "last", "on", "kind", "source")}, **line}
            for change in json.loads(text)["changes"] for line in change["lines"]]


def in_force(entry, day):
    if day.isoformat() < entry["first"] or (entry["last"] and day.isoformat() > entry["last"]):
        return False
    on = entry.get("on")
    # The list counts weekdays from Sunday.
    return not on or day.isoweekday() % 7 in on["weekdays"] or day.isoformat() in on["dates"]


def replaced(entry):
    """Whether the feed's departures of the line do not apply: it is suspended, split
    or shortened, another line runs them on some days, or ZET gives only an interval."""
    return bool(entry.get("suspended") or "partial" in entry or entry.get("notice", {}).keys() & {"standIn", "interval"})


def rerouted(entry):
    """Whether we already tell riders that the line leaves the route we draw. Some
    detours are only a note on a change of the kind "trasa"."""
    return bool(entry.get("suspended") or "partial" in entry or entry.get("notice", {}).get("unserved")
                or entry.get("kind") == "trasa")


def suspended_but_running(table, seen, entries, today):
    """Lines we show as not running, or as split, whose vehicles say otherwise.
    Detours in a `notice` are not judged: ZET marks closed stops as passed."""
    for entry in entries:
        if not (entry.get("suspended") or "partial" in entry) or "notice" in entry or not in_force(entry, today):
            continue
        since = seen.end - SHORT * HOUR
        if not in_force(entry, today - timedelta(1)):
            since = max(since, datetime(today.year, today.month, today.day, tzinfo=ZAGREB).timestamp())
        partial = entry.get("partial")
        served = {stop for other in partial["timetables"] for stop in other.get("stops", [])} if partial else set()
        trips = []
        for trip, data in seen.trips.items():
            if data["line"] != entry["broj"] or trip not in table.trips:
                continue
            route = [table.stops[stop][0] for stop, _ in table.trips[trip].stops]
            passed = {sequence - 1 for at, sequence, delay in data["passed"]
                      if at >= since and moving(sequence, delay) and 1 < sequence <= len(route)}
            if partial:
                shut = [index for index, name in enumerate(route) if name not in served
                        and any(gone["stop"] == name and gone.get("toward", route[-1]) == route[-1]
                                for gone in partial["unserved"])]
                running = shut and passed and min(passed) < shut[0] and max(passed) > shut[-1]
            else:
                running = len(passed) > 1
            if running:
                trips.append(f"{route[min(passed)]} to {route[max(passed)]}")
        if len(trips) >= 2:
            shown = "cut in between" if partial else "not running"
            yield Finding(entry["broj"], "running", f"{len(trips)} trips in the last {SHORT} h, for example from "
                          f"{trips[-1]}, but we show the line as {shown} ({entry['source']}).")


def metres(a, b):
    east = (b[1] - a[1]) * 111_320 * math.cos(math.radians(45.8))
    return east, (b[0] - a[0]) * 111_320


def distance(point, path):
    """Metres from a point to a path of (latitude, longitude)."""
    best = math.inf
    here = [metres(point, corner) for corner in path]
    for (x1, y1), (x2, y2) in zip(here, here[1:]):
        dx, dy = x2 - x1, y2 - y1
        length = dx * dx + dy * dy
        along = 0 if length == 0 else max(0, min(1, -(x1 * dx + y1 * dy) / length))
        best = min(best, math.hypot(x1 + along * dx, y1 + along * dy))
    return best


def nearest(point, path):
    """Where on the path a point falls: the corner before it, and the place itself."""
    best = (math.inf, 0, path[0])
    for index, (a, b) in enumerate(zip(path, path[1:])):
        (x1, y1), (x2, y2) = metres(point, a), metres(point, b)
        dx, dy = x2 - x1, y2 - y1
        length = dx * dx + dy * dy
        along = 0 if length == 0 else max(0, min(1, -(x1 * dx + y1 * dy) / length))
        place = (a[0] + along * (b[0] - a[0]), a[1] + along * (b[1] - a[1]))
        best = min(best, (math.hypot(x1 + along * dx, y1 + along * dy), index, place))
    return best[1:]


def driven(path, feed, streets):
    """The path with its stretch `feed` replaced by the streets the buses take, or
    None when the path does not have that stretch."""
    start, first = nearest(feed[0], path)
    end, last = nearest(feed[-1], [first, *path[start + 1:]])
    stretch = [first, *path[start + 1:start + end + 1], last]
    if any(distance(point, feed) > SAME_LINE for point in stretch) or any(
            distance(point, stretch) > SAME_LINE for point in feed):
        return None
    return path[:start + 1] + streets + path[start + end + 1:]


def correct(table, entries):
    """Put the streets of lib/route-lines.json into ZET's route lines. An entry whose
    stretch ZET has changed does nothing and is reported."""
    for entry in entries:
        feed, streets = ([(lat, lon) for lon, lat in entry[key]] for key in ("feed", "driven"))
        for line in entry["lines"]:
            shapes = [shape for shape in table.routes.get(line, ()) if shape in table.shapes]
            fixed = {shape: path for shape in shapes if (path := driven(table.shapes[shape], feed, streets))}
            table.shapes.update(fixed)
            if shapes and not fixed:
                yield Finding(line, "outdated", f"towards {entry['toward']}, {entry['streets']}.")


def underway(table, seen):
    """Positions of vehicles between the first and the last stop, by line and trip."""
    found = defaultdict(lambda: defaultdict(list))
    for trip, data in seen.trips.items():
        if trip not in table.trips:
            continue
        last = len(table.trips[trip].stops)
        at_stop = {at: sequence for at, sequence, delay in data["passed"]
                   if moving(sequence, delay) and 1 < sequence < last}
        for at, lat, lon in data["positions"]:
            if at in at_stop:
                found[data["line"]][trip].append((lat, lon))
    return found


def astray(table, positions):
    """Places where a line's vehicles keep leaving every route we show for it."""
    for line, trips in positions.items():
        paths = [table.shapes[shape] for shape in table.routes[line] if shape in table.shapes]
        if not paths:
            continue
        for direction in sorted({table.trips[trip].direction for trip in trips}):
            same_way = [trip for trip in trips if table.trips[trip].direction == direction]
            off = [(trip, point) for trip in same_way for point in trips[trip]
                   if all(distance(point, path) > ASTRAY for path in paths)]
            # One lost bus wanders; a detour takes different trips to the same place.
            place, there = None, set()
            for _, centre in off:
                near = {trip for trip, point in off if math.hypot(*metres(centre, point)) <= SAME_PLACE}
                if len(near) > len(there):
                    place, there = centre, near
            if len(there) >= MIN_ASTRAY_TRIPS and len(there) / len(same_way) >= ASTRAY_SHARE:
                stop = min(table.stops.values(), key=lambda stop: math.hypot(*metres(place, stop[1:])))[0]
                last = table.stops[table.trips[same_way[0]].stops[-1][0]][0]
                yield Finding(line, "elsewhere", f"{len(there)} of {len(same_way)} trips towards {last} were seen over "
                              f"{ASTRAY} m from the route we show, near {stop} ({place[0]}, {place[1]}).")


def sections(table, trip):
    """The route between each two stops, as cut from the trip's shape."""
    path = table.shapes[table.trips[trip].shape]
    cuts, start = [], 0
    for stop, _ in table.trips[trip].stops:
        place = table.stops[stop][1:]
        start = min(range(start, len(path)), key=lambda index: math.hypot(*metres(place, path[index])))
        cuts.append(start)
    return [path[first:last + 1] if last > first else [path[first]] * 2 for first, last in zip(cuts, cuts[1:])]


def unvisited(table, seen, positions):
    """Parts of a line's route where its vehicles should have been seen and never were."""
    for line, trips in positions.items():
        patterns = defaultdict(list)
        for trip in trips:
            if table.trips[trip].shape in table.shapes:
                patterns[tuple(stop for stop, _ in table.trips[trip].stops)].append(trip)
        for stops, runs in patterns.items():
            times = [at for _, at in table.trips[runs[0]].stops]
            points, expected = [], [0] * (len(stops) - 1)
            for trip in runs:
                # ZET often recognises a bus only some stops into its trip.
                first = min(sequence for _, sequence, delay in seen.trips[trip]["passed"]
                            if sequence > 1 and moving(sequence, delay)) - 1
                left = times[-1] - times[first]
                if left > 0:
                    points += trips[trip]
                    for index in range(first, len(expected)):
                        expected[index] += len(trips[trip]) * (times[index + 1] - times[index]) / left
            if sum(expected) < MIN_EXPECTED:
                continue
            missing = [all(distance(point, section) > NEAR for point in points)
                       for section in sections(table, runs[0])]
            index = 0
            while index < len(missing):
                end = index
                while end < len(missing) and missing[end]:
                    end += 1
                due = sum(expected[index:end])
                if due >= MIN_EXPECTED and end - index >= MIN_SECTIONS:
                    yield Finding(line, "unvisited", f"no vehicle between {table.stops[stops[index]][0]} and "
                                  f"{table.stops[stops[end]][0]} (towards {table.stops[stops[-1]][0]}) among "
                                  f"{len(points)} positions of {len(runs)} trips; about {due:.0f} were expected.")
                index = max(end, index + 1)


def fetch(path):
    # Cloudflare refuses Python's default agent on this site.
    request = urllib.request.Request(SITE + path, headers={"User-Agent": "doseg-watchdog"})
    for attempt in range(3):
        try:
            with urllib.request.urlopen(request, timeout=60) as response:
                return json.load(response)
        except (urllib.error.URLError, TimeoutError, json.JSONDecodeError):
            if attempt == 2:
                raise
            time.sleep(20)  # a deploy answers 502 for some seconds


def live_problems(running, now, latest, polls):
    """What is wrong with live vehicles as a whole. The time of the last fetch is
    watch_health.py's to judge; this looks at what the fetches brought."""
    if running < MIN_RUNNING:
        return []
    found = []
    if latest is None or now - latest > SLOT:
        found.append("no live vehicle data stored since "
                     + (f"{local(latest):%b %-d %H:%M}" if latest else "the last two days"))
    most = max(len(poll) for poll in polls)
    if most < running * MIN_LIVE_SHARE:
        found.append(f"doseg.hr/api/vehicles shows {most} vehicles while {running} trips are scheduled right now")
    first, last = polls[0], polls[-1]
    both = first.keys() & last.keys()
    if len(both) >= MIN_RUNNING // 2 and all(first[trip] == last[trip] for trip in both):
        found.append(f"none of {len(both)} live vehicles moved between two looks, so positions are frozen")
    return found


def poll_vehicles(times=3, pause=45):
    # The first answer after a deploy is empty, and each answer is what the previous request fetched.
    polls = []
    for index in range(times):
        if index:
            time.sleep(pause)
        polls.append({vehicle["tripId"]: (vehicle["lat"], vehicle["lon"]) for vehicle in fetch("/api/vehicles")})
    return [poll for poll in polls if poll] or [{}]


def compare(table, now, entries):
    """Every mismatch by line, and the lines too unreliable to judge."""
    start = now - WINDOW * HOUR
    seen = Seen([fetch(f"/api/rt/trips-seen?from={at}&to={at + SHORT * HOUR}")
                 for at in range(start, now, SHORT * HOUR)], start, now)
    # Dark lines are judged by line number, so a feed that changed since still counts for them.
    known = sum(trip in table.trips for trip in seen.trips)
    if known < len(seen.trips) / 2:
        print(f"::warning::Only {known} of {len(seen.trips)} live trips are in this timetable, so detours may be missed")

    def away(line, day):
        return any(entry["broj"] == line and replaced(entry) and in_force(entry, day) for entry in entries)

    found, unsure = [], []
    suspects = dark_lines(table, seen, away)
    since = now - (BASELINE_DAYS + WINDOW // 24 + 1) * 24 * HOUR

    def history(line):
        points = []
        for at in range(since, now, 10 * 24 * HOUR):
            points += fetch(f"/api/rt/history?route={line}&from={at}&to={min(at + 10 * 24 * HOUR, now)}")["points"]
            time.sleep(1)
        return [(point["ts"], point["maxDelay"]) for point in points]

    if suspects:
        departing = Counter(table.trips[trip].line for trip, _, _ in table.on(local(now).date()))
        busy = [history(line) for line, _ in departing.most_common(4)]
    for line, (kind, hours, slots, trips) in sorted(suspects.items()):
        usual = baseline(table, history(line), busy, line, now)
        if usual < BASELINE_SHARE:
            unsure.append(line)
            continue
        last = max(seen.moved[line], default=None)
        when = f"since {local(last):%b %-d %H:%M}" if last else f"for {WINDOW} h or longer"
        what = (f"no moving vehicle {when}, with {trips} departures due in that time" if kind == "none" else
                f"most of the last {hours} h only vehicles stuck on one trip with delays over "
                f"{PLAUSIBLE_DELAY // 60} min, with {trips} departures due")
        found.append(Finding(line, kind, f"{what}. Before that it was seen in at least {usual:.0%} of the half-hours "
                                         f"with a departure on three days of four."))
    today = local(now).date()
    found += correct(table, json.loads(ROUTE_LINES.read_text()))
    found += suspended_but_running(table, seen, entries, today)
    # Positions go back days, so a detour that ended meanwhile still explains them.
    told = {entry["broj"] for entry in entries if rerouted(entry)
            and any(in_force(entry, today - timedelta(back)) for back in range(WINDOW // 24 + 1))}
    positions = {line: trips for line, trips in underway(table, seen).items() if line not in told}
    found += astray(table, positions)
    found += unvisited(table, seen, positions)
    return seen, found, unsure


KINDS = {
    "none": "No vehicle seen. Unconfirmed: ZET may have stopped the line, or its buses send no data.",
    "stuck": "Vehicles do not follow the timetable. Unconfirmed: the line may be split, shortened or rerouted.",
    "running": "Vehicles run where we say none do.",
    "elsewhere": "Vehicles away from the route we show. A detour, or a wrong route line in ZET's feed.",
    "unvisited": "Vehicles stay away from part of the route we show. Probably shortened, split or detoured.",
    "outdated": "ZET changed the route line we correct. Check the new one, then remove the entry from `lib/route-lines.json`.",
}


def report(found, unsure, now, run):
    rows = [f"Checked {local(now):%b %-d, %Y %H:%M} Zagreb time. [Run]({run}). Riders see none of this. Check each "
            "line with ZET before changing `lib/suspensions.json`.", ""]
    for kind, meaning in KINDS.items():
        lines = [item for item in found if item.kind == kind]
        if lines:
            rows += [f"### {meaning}", ""]
            rows += [f"- **[{item.line}]({SITE}/linije/{item.line})**: {item.text}" for item in lines] + [""]
    if unsure:
        rows += [f"Also dark, but these lines often drop out of ZET's data, so this says nothing: {', '.join(unsure)}.", ""]
    keys = " ".join(sorted({f"{item.line}:{item.kind}" for item in found}))
    return "\n".join(rows + [f"<!-- found: {keys} -->"])


def gh(*args, **options):
    return subprocess.run(["gh", *args], check=True, text=True, capture_output=True, **options).stdout


def publish(found, body):
    """One issue, rewritten each run. A comment, which notifies, only for something new."""
    issues = json.loads(gh("issue", "list", "--state", "open", "--search", f'"{TITLE}" in:title',
                           "--json", "number,title,body"))
    issue = next((issue for issue in issues if issue["title"] == TITLE), None)
    if issue is None:
        if found:
            gh("issue", "create", "--title", TITLE, "--body-file", "-", input=body)
        return
    number = str(issue["number"])
    before = set(issue["body"].rpartition("<!-- found: ")[2].partition(" -->")[0].split())
    gh("issue", "edit", number, "--body-file", "-", input=body)
    new = [item for item in found if f"{item.line}:{item.kind}" not in before]
    if new:
        gh("issue", "comment", number, "--body-file", "-",
           input="New:\n" + "\n".join(f"- **{item.line}**: {item.text}" for item in new))
    if not found:
        gh("issue", "close", number, "--comment", "Every line matches again.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("timetable", help="ZET's GTFS zip")
    parser.add_argument("--publish", action="store_true", help="update the GitHub issue")
    args = parser.parse_args()
    now = int(time.time()) // SNAPSHOT * SNAPSHOT
    table = Timetable(args.timetable, local(now).date())
    seen, found, unsure = compare(table, now, listed(LIST.read_text()))
    run = "{GITHUB_SERVER_URL}/{GITHUB_REPOSITORY}/actions/runs/{GITHUB_RUN_ID}".format_map(
        defaultdict(str, os.environ))
    body = report(found, unsure, now, run)
    print(body)
    if args.publish:
        publish(found, body)
    clock = time.time()
    running = sum(leaves <= clock <= arrives for back in (0, 1)
                  for _, leaves, arrives in table.on(local(clock).date() - timedelta(back)))
    broken = "; ".join(live_problems(running, clock, max(seen.snapshots, default=None), poll_vehicles()))
    if broken:
        with open(os.environ.get("GITHUB_OUTPUT", os.devnull), "a") as out:
            print(f"problems={broken}", file=out)
        sys.exit(f"::error::{broken}")
