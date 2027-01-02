from collections import defaultdict
from datetime import date, datetime, timedelta
from pathlib import Path
import math
import tempfile
import unittest
from unittest import mock
from zipfile import ZipFile

import watch_vehicles as watch
from watch_vehicles import HOUR, SNAPSHOT, ZAGREB, Seen, Timetable

TODAY = date(2027, 1, 14)
NOW = int(datetime(2027, 1, 14, 20, tzinfo=ZAGREB).timestamp())
STOPS = 8  # 1 km apart, 2 min each


def feed(path, lines):
    """Lines as {name: vehicles}, each vehicle leaving hourly from 6 to 21 on every day."""
    trips, times = [], []
    for line, vehicles in lines.items():
        for vehicle in range(vehicles):
            for hour in range(6, 22):
                for half in (0, 30):
                    trip = f"{line}-{vehicle}-{hour}-{half}"
                    trips.append(f"{line},all,{trip},0,{line}{vehicle},road")
                    times += [f"{trip},{hour:02}:{half + hour % 5 + 2 * stop:02}:00,s{stop},{stop + 1}" for stop in range(STOPS)]
    days = [TODAY + timedelta(day) for day in range(-70, 30)]
    files = {
        "routes.txt": ["route_id,route_type"] + [f"{line},3" for line in lines],
        "trips.txt": ["route_id,service_id,trip_id,direction_id,block_id,shape_id"] + trips,
        "stop_times.txt": ["trip_id,arrival_time,stop_id,stop_sequence"] + times,
        "stops.txt": ["stop_id,stop_name,stop_lat,stop_lon"] + [f"s{s},Stop {s},{45.8 + s / 111.32},16" for s in range(STOPS)],
        "shapes.txt": ["shape_id,shape_pt_sequence,shape_pt_lat,shape_pt_lon"]
        + [f"road,{s},{45.8 + s / 111.32},16" for s in range(STOPS)],
        "calendar_dates.txt": ["service_id,date,exception_type"] + [f"all,{day:%Y%m%d},1" for day in days],
    }
    with ZipFile(path, "w") as archive:
        for name, rows in files.items():
            archive.writestr(name, "\n".join(rows))


def drive(table, lines, start, end, stop_at=STOPS, east=0.0):
    """An answer of /api/rt/trips-seen in which `lines` run on time up to a stop."""
    trips = defaultdict(lambda: {"routeId": "", "passed": [], "positions": []})
    day = watch.local(start).date()
    while day <= watch.local(end).date():
        for trip, leaves, _ in table.on(day):
            line = table.trips[trip].line
            for at in range(int(leaves // SNAPSHOT * SNAPSHOT), int(leaves) + 15 * 60, SNAPSHOT):
                stop = int(at - leaves) // 120
                if line in lines and start <= at < end and 0 <= stop < stop_at:
                    key = f"{trip}@{day}"
                    trips[key]["routeId"] = line
                    trips[key]["passed"].append((at, stop + 1, 20))
                    trips[key]["positions"].append((at, 45.8 + stop / 111.32, 16 + (east if stop > 2 else 0)))
        day += timedelta(1)
    # Trip ids repeat daily, as ZET's do.
    joined = {}
    for key, data in trips.items():
        known = joined.setdefault(key.split("@")[0], {"routeId": data["routeId"], "passed": [], "positions": []})
        known["passed"] += data["passed"]
        known["positions"] += data["positions"]
    return {"snapshots": list(range(int(start), int(end), SNAPSHOT)), "trips": joined}


def nobody(line, day):
    return False


class VehicleTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.folder = tempfile.TemporaryDirectory()
        cls.addClassCleanup(cls.folder.cleanup)
        path = Path(cls.folder.name) / "zet.zip"
        feed(path, {"1": 1, "2": 5, "3": 1})
        cls.table = Timetable(path, TODAY)

    def seen(self, *answers, hours=48):
        return Seen(answers, NOW - hours * HOUR, NOW)

    def run_of(self, lines, hours=48, until=0, **options):
        return drive(self.table, lines, NOW - hours * HOUR, NOW - until * HOUR, **options)

    def test_lines_that_run_are_not_reported(self):
        seen = self.seen(self.run_of({"1", "2", "3"}))
        self.assertEqual(watch.dark_lines(self.table, seen, nobody), {})
        positions = watch.underway(self.table, seen)
        self.assertEqual(set(positions), {"1", "2", "3"})
        self.assertEqual(list(watch.astray(self.table, positions)), [])
        self.assertEqual(list(watch.unvisited(self.table, seen, positions)), [])

    def test_a_line_dark_for_two_days_is_reported(self):
        found = watch.dark_lines(self.table, self.seen(self.run_of({"2", "3"})), nobody)
        self.assertEqual(set(found), {"1"})
        self.assertEqual(found["1"][:2], ("none", 48))

    def test_buses_stuck_on_one_trip_are_reported(self):
        trip = next(trip for trip, data in self.table.trips.items() if data.line == "1")
        running = self.run_of({"2", "3"})
        running["trips"][trip] = {"routeId": "1", "positions": [],
                                  "passed": [(at, 4, 9000) for at in running["snapshots"]]}
        running["trips"]["ghost"] = {"routeId": "1", "positions": [], "passed": [(NOW - 47 * HOUR, 3, 60)]}
        found = watch.dark_lines(self.table, self.seen(running), nobody)
        self.assertEqual({line: item[0] for line, item in found.items()}, {"1": "stuck"})

    def test_one_dark_day_counts_only_for_a_line_with_many_vehicles(self):
        day_before = drive(self.table, {"1", "2", "3"}, NOW - 48 * HOUR, NOW - 24 * HOUR)
        today = self.run_of({"3"}, hours=24)
        found = watch.dark_lines(self.table, self.seen(day_before, today), nobody)
        self.assertEqual({line: item[:2] for line, item in found.items()}, {"2": ("none", 24)})

    def test_an_outage_is_not_a_dark_line(self):
        answer = {"snapshots": [], "trips": {}}
        self.assertEqual(watch.dark_lines(self.table, self.seen(answer), nobody), {})

    def test_a_line_shown_as_suspended_is_not_reported_dark(self):
        found = watch.dark_lines(self.table, self.seen(self.run_of({"2", "3"})), lambda line, day: line == "1")
        self.assertEqual(found, {})

    def test_waiting_trips_and_absurd_delays_are_not_movement(self):
        self.assertFalse(watch.moving(1, 0))
        self.assertFalse(watch.moving(6, 13046))
        self.assertTrue(watch.moving(1, -40))
        self.assertTrue(watch.moving(5, 0))

    def test_baseline_is_low_for_lines_that_often_drop_out(self):
        start = NOW - 32 * 24 * HOUR
        minutes = [(at, 60) for at in range(start, NOW, 600)]
        self.assertEqual(watch.baseline(self.table, minutes, [minutes], "1", NOW), 1.0)
        patchy = [(at, delay) for at, delay in minutes if watch.local(at).day % 3]
        self.assertLess(watch.baseline(self.table, patchy, [minutes], "1", NOW), 0.8)
        self.assertEqual(watch.baseline(self.table, [], [[]], "1", NOW), 0)

    def test_a_line_dark_for_weeks_was_still_reliable_before(self):
        everyone = [(at, 60) for at in range(NOW - 60 * 24 * HOUR, NOW, 600)]
        before = [point for point in everyone if point[0] < NOW - 30 * 24 * HOUR]
        self.assertEqual(watch.baseline(self.table, before, [everyone], "1", NOW), 1.0)

    def test_vehicles_on_a_suspended_line_are_reported(self):
        entry = {"broj": "1", "suspended": True, "first": "2027-01-01", "last": None, "source": "https://x"}
        seen = self.seen(self.run_of({"1"}))
        found = list(watch.suspended_but_running(self.table, seen, [entry], TODAY))
        self.assertEqual([(item.line, item.kind) for item in found], [("1", "running")])
        over = {**entry, "last": "2027-01-13"}
        self.assertEqual(list(watch.suspended_but_running(self.table, seen, [over], TODAY)), [])

    def test_vehicles_across_the_closed_part_of_a_split_line_are_reported(self):
        entry = {"broj": "1", "first": "2027-01-01", "last": None, "source": "https://x",
                 "partial": {"unserved": [{"stop": "Stop 3"}, {"stop": "Stop 4", "toward": "Stop 7"},
                                          {"stop": "Stop 6"}], "timetables": [{"stops": ["Stop 6"]}]}}
        short = self.seen(self.run_of({"1"}, stop_at=4))
        self.assertEqual(list(watch.suspended_but_running(self.table, short, [entry], TODAY)), [])
        whole = self.seen(self.run_of({"1"}))
        self.assertEqual(len(list(watch.suspended_but_running(self.table, whole, [entry], TODAY))), 1)
        detour = {**entry, "notice": {"unserved": [{"stop": "Stop 3"}]}}
        self.assertEqual(list(watch.suspended_but_running(self.table, whole, [detour], TODAY)), [])

    def test_the_real_list_can_be_read(self):
        entries = watch.listed(watch.LIST.read_text())
        self.assertTrue(entries)
        self.assertEqual(list(watch.suspended_but_running(self.table, self.seen(), entries, date(2026, 12, 29))), [])
        self.assertTrue(all(isinstance(watch.replaced(entry) and watch.rerouted(entry), bool) for entry in entries))

    def test_a_change_that_is_only_a_note_leaves_the_line_judged(self):
        text = watch.json.dumps({"checked": "2027-01-14T10:00", "changes": [
            {"first": "2027-01-01", "last": None, "source": "https://x", "lines": [{"broj": "1", "note": "x"}]},
            {"first": "2027-01-01", "last": None, "source": "https://x", "kind": "trasa", "lines": [{"broj": "2"}]},
            {"first": "2027-01-01", "last": "2027-01-01", "source": "https://x", "all": True, "lines": []}]})
        note, detour = watch.listed(text)
        self.assertFalse(watch.replaced(note) or watch.rerouted(note) or watch.replaced(detour))
        self.assertTrue(watch.rerouted(detour))
        seen = self.seen(self.run_of({"1"}))
        self.assertEqual(list(watch.suspended_but_running(self.table, seen, [note, detour], TODAY)), [])

    def test_an_interval_replaces_the_departures_but_not_the_route(self):
        entry = {"notice": {"interval": "svakih 20 minuta", "unserved": []}}
        self.assertTrue(watch.replaced(entry))
        self.assertFalse(watch.rerouted(entry))

    def test_a_wrong_route_line_is_corrected_until_zet_changes_it(self):
        east = [(45.8 + stop / 111.32, 16.01) for stop in range(3, STOPS)]
        entry = {"lines": ["1"], "toward": "Stop 7", "streets": "x",
                 "feed": [(16, 45.8 + stop / 111.32) for stop in range(3, STOPS)], "driven": [(b, a) for a, b in east]}
        moved = watch.underway(self.table, self.seen(self.run_of({"1"}, east=0.01)))
        usual = watch.underway(self.table, self.seen(self.run_of({"1"})))
        with mock.patch.dict(self.table.shapes):
            self.assertEqual(list(watch.correct(self.table, [entry])), [])
            self.assertEqual(self.table.shapes["road"][3:-1], east)
            self.assertEqual(list(watch.astray(self.table, moved)), [])
            self.assertEqual([item.kind for item in watch.astray(self.table, usual)], ["elsewhere"])
            corrected = list(self.table.shapes["road"])
            self.assertEqual([item.kind for item in watch.correct(self.table, [entry])], ["outdated"])
            self.assertEqual(self.table.shapes["road"], corrected)
        back = {**entry, "feed": entry["feed"][::-1]}
        with mock.patch.dict(self.table.shapes):
            self.assertEqual([item.kind for item in watch.correct(self.table, [back])], ["outdated"])

    def test_a_straight_stretch_is_not_corrected_in_the_other_direction(self):
        straight, streets = [(45.8, 16), (45.81, 16)], [(45.8, 16), (45.805, 16.01), (45.81, 16)]
        path = [(45.79, 16), *straight, (45.82, 16)]
        self.assertIn(streets[1], watch.driven(path, straight, streets))
        self.assertIsNone(watch.driven(path[::-1], straight, streets))

    def test_the_real_route_lines_join_the_stretch_they_replace(self):
        for entry in watch.json.loads(watch.ROUTE_LINES.read_text()):
            feed, streets = ([(lat, lon) for lon, lat in entry[key]] for key in ("feed", "driven"))
            self.assertLess(max(math.hypot(*watch.metres(feed[end], streets[end])) for end in (0, -1)), 25)
            self.assertGreater(max(watch.distance(point, feed) for point in streets), 75)
            self.assertEqual(watch.driven(feed, feed, streets)[1:-1], streets)

    def test_a_change_can_apply_on_some_days_only(self):
        entry = {"first": "2026-11-28", "last": "2027-01-07", "on": {"weekdays": [0, 5, 6], "dates": ["2027-01-06"]}}
        days = [day for day in range(1, 9) if watch.in_force(entry, date(2027, 1, day))]
        self.assertEqual(days, [1, 2, 3, 6])

    def test_a_detour_and_a_shortened_route_are_reported(self):
        detour = watch.underway(self.table, self.seen(self.run_of({"1"}, east=0.01)))
        self.assertEqual([item.kind for item in watch.astray(self.table, detour)], ["elsewhere"])
        cut = self.seen(self.run_of({"2"}, stop_at=4))
        short = watch.underway(self.table, cut)
        self.assertEqual(list(watch.astray(self.table, short)), [])
        found = list(watch.unvisited(self.table, cut, short))
        self.assertEqual([item.kind for item in found], ["unvisited"])
        self.assertIn("between Stop 4 and Stop 7", found[0].text)

    def test_live_vehicles_as_a_whole(self):
        here = {str(trip): (45.8, 16.0) for trip in range(60)}
        there = {trip: (45.9, 16.0) for trip in here}
        self.assertEqual(watch.live_problems(70, NOW, NOW - 300, [here, there]), [])
        self.assertIn("positions are frozen", watch.live_problems(70, NOW, NOW - 300, [here, here])[0])
        self.assertIn("shows 0 vehicles while 70", watch.live_problems(70, NOW, NOW - 300, [{}])[0])
        self.assertIn("stored since Jan 14 18:00", watch.live_problems(70, NOW, NOW - 2 * HOUR, [here, there])[0])
        self.assertEqual(watch.live_problems(5, NOW, None, [{}]), [], "nothing to expect at night")


class IssueTests(unittest.TestCase):
    item = watch.Finding("106", "none", "40 departures.")

    def publish(self, found, issues):
        body = watch.report(found, [], NOW, "https://run")
        with mock.patch.object(watch, "gh", side_effect=lambda *args, **options: watch.json.dumps(issues)) as gh:
            watch.publish(found, body)
        return [call.args[1] for call in gh.call_args_list[1:]], body

    def test_only_something_new_notifies(self):
        self.assertEqual(self.publish([], [])[0], [])
        calls, body = self.publish([self.item], [])
        self.assertEqual(calls, ["create"])
        issue = {"number": 7, "title": watch.TITLE, "body": body}
        self.assertEqual(self.publish([self.item], [issue])[0], ["edit"])
        self.assertEqual(self.publish([self.item, watch.Finding("8", "few", "x")], [issue])[0], ["edit", "comment"])
        self.assertEqual(self.publish([], [issue])[0], ["edit", "close"])


if __name__ == "__main__":
    unittest.main()
