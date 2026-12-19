"""Check candidate GTFS service directly, without using the deployed router."""

import csv
import io
import re
from collections import defaultdict
from datetime import date
from pathlib import Path
from zipfile import BadZipFile, ZipFile

from zet_service import DAY, WEEK, schedule


ZET = {"0": "tram", "3": "bus"}
RAIL = {"2": "train"}
PROBES = {
    "8": ("tram", "Mihaljevac", "Kamenarka"),
    "35": ("tram", "Kvaternikov trg", "Kamenarka"),
    "269": ("bus", "Borongaj", "Iver"),
    "train": ("train", "Zagreb Glavni kolodvor", "Sesvete"),
}


def rows(feed, name):
    with feed.open(name + ".txt") as source:
        yield from csv.DictReader(io.TextIOWrapper(source, "utf-8-sig"))


def services(feed, day):
    stamp = day.strftime("%Y%m%d")
    active = set()
    if "calendar.txt" in feed.namelist():
        active = {r["service_id"] for r in rows(feed, "calendar")
                  if r["start_date"] <= stamp <= r["end_date"]
                  and r[WEEK[day.weekday()]] == "1"}
    if "calendar_dates.txt" in feed.namelist():
        for r in rows(feed, "calendar_dates"):
            if r["date"] == stamp:
                {"1": active.add, "2": active.discard}[r["exception_type"]](r["service_id"])
    return active


def clock(value):
    if not re.fullmatch(r"\d{1,2}:[0-5]\d:[0-5]\d", value):
        raise ValueError(f"Invalid GTFS time: {value}")
    h, m, s = map(int, value.split(":"))
    return h * 3600 + m * 60 + s


def journey(line, trip, calls):
    _, origin, destination = PROBES[line]
    start = None
    for sequence, name, row in sorted(calls, key=lambda call: call[0]):
        if name == origin and row.get("pickup_type") != "1":
            start = sequence, row["departure_time"]
        if name != destination or row.get("drop_off_type") == "1" or not start:
            continue
        seq, departure = start
        arrival = row["arrival_time"]
        if sequence <= seq or clock(arrival) <= clock(departure):
            continue
        if line == "35" and 5 <= clock(departure) // 3600 % 24 < 22:
            continue
        return {"trip_id": trip, "from": origin, "to": destination,
                "departure": departure, "arrival": arrival}


def inspect_feed(feed, modes, days):
    active = {day: services(feed, day) for day in days}
    routes = {r["route_id"]: (modes[r["route_type"]], r.get("route_short_name"))
              for r in rows(feed, "routes") if r["route_type"] in modes}
    stops = {r["stop_id"]: r["stop_name"] for r in rows(feed, "stops")}
    candidates = defaultdict(list)
    seen = set()
    for r in rows(feed, "trips"):
        if not r["trip_id"] or r["trip_id"] in seen:
            raise ValueError(f"Empty or duplicate trip_id: {r['trip_id']}")
        seen.add(r["trip_id"])
        if r["route_id"] not in routes:
            continue
        mode, number = routes[r["route_id"]]
        line = "train" if mode == "train" else number
        for day, ids in active.items():
            if r["service_id"] in ids:
                days[day]["trips"][mode] += 1
                if line in PROBES and PROBES[line][0] == mode:
                    candidates[r["trip_id"]].append((day, line))
    calls = defaultdict(list)
    for r in rows(feed, "stop_times"):
        trip = r["trip_id"]
        if trip in candidates:
            calls[trip].append((int(r["stop_sequence"]), stops[r["stop_id"]], r))
    for trip, probes in candidates.items():
        for day, line in probes:
            journeys = days[day]["journeys"]
            if line != "train" and line in journeys:
                continue
            if sample := journey(line, trip, calls[trip]):
                if line == "train":
                    sample["waitSeconds"] = (clock(sample["departure"]) - clock("07:05:00")) % 86400
                    if line in journeys and journeys[line]["waitSeconds"] <= sample["waitSeconds"]:
                        continue
                journeys[line] = sample


def inspect_service(zet: Path, rail: Path, today: date) -> dict:
    reasons = []
    result = {"effective": None, "reasons": reasons}
    try:
        dates, trips, declared = schedule(zet)
        if not dates:
            raise ValueError("No ZET service dates")
        first = min(dates)
        activation = max(first, today)
        result.update(effective=first.isoformat(), zet_trips=trips)
        if first != declared and (first > today or (declared and declared > today)):
            reasons.append("ZET declared start does not match first service")
        if activation not in dates:
            reasons.append(f"No ZET service on {activation}")
        else:
            last = activation
            while last + DAY in dates:
                last += DAY
            result["through"] = last.isoformat()
        checks = [activation]
        if activation.weekday() >= 5:
            checks.append(activation + (7 - activation.weekday()) * DAY)
        days = {day: {"trips": dict.fromkeys(["tram", "bus", "train"], 0), "journeys": {}}
                for day in checks}
        result["days"] = {day.isoformat(): evidence for day, evidence in days.items()}
        for path, modes in ((zet, ZET), (rail, RAIL)):
            with ZipFile(path) as feed:
                if modes == RAIL and activation > today:
                    days[today] = {"trips": {"train": 0}, "journeys": {}}
                inspect_feed(feed, modes, days)
        if activation > today:
            result["railToday"] = days.pop(today)
            if "train" not in result["railToday"]["journeys"]:
                reasons.append(f"{today}: no direct Glavni → Sesvete train")
        for day, evidence in days.items():
            for line, (mode, origin, destination) in PROBES.items():
                if line not in evidence["journeys"]:
                    label = "train" if line == "train" else f"{mode} {line}"
                    reasons.append(f"{day}: no {label} journey {origin} → {destination}")
    except (BadZipFile, OSError, KeyError, ValueError, TypeError, StopIteration, csv.Error) as error:
        reasons.append(f"Invalid GTFS: {type(error).__name__}: {error}")
    return result
