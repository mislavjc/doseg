import json
import tempfile
import unittest
from pathlib import Path
from zipfile import ZipFile

from check_departures import check

LINE = {"stops": ["A", "B", "C"], "patterns": ["0:0 1 2"], "runs": ["0:5 5"], "tables": ["0:480 960"], "days": "0"}
PAGE = {"slug": "b", "lat": 45.8, "lon": 16, "firstDeparture": "8:05", "lastDeparture": "0:05",
        "lines": [{"broj": "7", "isNight": False}]}


class CheckDeparturesTests(unittest.TestCase):
    def problems(self, line=None, page=None, hours=(8, 24)):
        """A line 7 from A over B to C at 8:00 and 24:00 on Thursday, January 7."""
        with tempfile.TemporaryDirectory() as root:
            path = Path(root, "zet.zip")
            with ZipFile(path, "w") as z:
                z.writestr("routes.txt", "route_id,route_type,route_short_name\n7,0,7\n")
                z.writestr("trips.txt", "route_id,service_id,trip_id,direction_id\n7,w,x,0\n7,w,y,0\n")
                z.writestr("calendar_dates.txt", "service_id,date,exception_type\nw,20270107,1\n")
                z.writestr("stops.txt", "stop_id,stop_name,stop_lat,stop_lon\n"
                                        "a,A,45.7,16\nb,B,45.8,16\nc,C,45.9,16\n")
                z.writestr("stop_times.txt", "trip_id,departure_time,stop_id,stop_sequence\n" + "".join(
                    f"{trip},{hour:02}:{5 * n:02}:00,{stop},{n}\n"
                    for trip, hour in zip("xy", hours) for n, stop in enumerate("abc")))
            files = {
                "data/linije/index.json": {"lines": [{"broj": "7"}]},
                "data/linije/7.json": {"stopTimes": LINE | (line or {})},
                "data/stanice/index.json": {"serviceDates": {"radniDan": "2027-01-07"},
                                            "stops": [{"name": "B", "slug": "b"}]},
                "data/stanice/b.json": PAGE | (page or {}),
            }
            fatal, minor, _ = check(path, lambda name: json.loads(json.dumps(files[name])))
        return fatal + minor

    def test_same_departures_pass(self):
        self.assertEqual(self.problems(), [])

    def test_a_missing_an_extra_and_a_moved_departure_are_named(self):
        self.assertIn("line 7, A towards B (direction 0), 2027-01-07: 24:00 is missing",
                      self.problems({"tables": ["0:480"]}))
        self.assertIn("line 7, A towards B (direction 0), 2027-01-07: 10:00 is not in the feed",
                      self.problems({"tables": ["0:480 120 840"]}))
        self.assertIn("line 7, B towards C (direction 0), 2027-01-07: 8:05 is missing",
                      self.problems({"runs": ["0:6 4"]}))

    def test_a_wrong_last_departure_is_named(self):
        self.assertEqual(self.problems(page={"lastDeparture": "0:35"}),
                         ["stop b: page says 8:05 to 0:35, the feed 8:05 to 0:05"])

    def test_a_stops_day_runs_from_three_to_three(self):
        for hours, table, last in (((0, 8), "0:0 480", "0:05"), ((2, 8), "0:120 360", "2:05"),
                                   ((8, 26), "0:480 1080", "2:05"), ((8, 28), "0:480 1200", "8:05")):
            self.assertEqual(self.problems({"tables": [table]}, {"lastDeparture": last}, hours), [])


if __name__ == "__main__":
    unittest.main()
