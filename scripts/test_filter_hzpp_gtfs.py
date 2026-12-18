import csv
import io
import subprocess
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path


class ZagrebFeedTest(unittest.TestCase):
    def filter_feed(self, files):
        with tempfile.TemporaryDirectory() as directory:
            src = Path(directory, "raw.zip")
            dst = Path(directory, "zagreb.zip")
            with zipfile.ZipFile(src, "w") as z:
                for name, contents in files.items():
                    z.writestr(name, contents)
            subprocess.run(
                [sys.executable, Path(__file__).with_name("filter-hzpp-gtfs.py"), src, dst],
                check=True, capture_output=True,
            )
            with zipfile.ZipFile(dst) as z:
                return {name: list(csv.DictReader(io.StringIO(z.read(name).decode())))
                        for name in z.namelist()}

    def setUp(self):
        self.files = {
            "agency.txt": "agency_name\nHZPP\n",
            "routes.txt": "route_id\nlocal\nother\n",
            "stops.txt": "stop_id,stop_lat,stop_lon\nZ,45.815,15.977\nA,44,16\nB,44,17\n",
            "trips.txt": (
                "route_id,service_id,trip_id\n"
                "local,first,1\nlocal,second,2\nlocal,extra,3\nlocal,second,4\nother,far,5\n"
            ),
            "stop_times.txt": "trip_id,stop_id,stop_sequence,arrival_time,departure_time\n" +
                "".join(f"{i},A,2,09:00:00,09:00:00\n"
                        f"{i},{'Z' if i < 4 else 'B'},1,08:00:00,08:00:00\n"
                        for i in range(1, 6)),
            "calendar_dates.txt": (
                "service_id,date,exception_type\n"
                "first,20261218,2\nsecond,20261220,1\nextra,20261219,1\nfar,20261219,1\n"
            ),
        }

    def test_shared_shape_preserves_weeks_weekends_and_exceptions(self):
        self.files["calendar.txt"] = (
            "service_id,start_date,end_date,monday,tuesday,wednesday,thursday,friday,saturday,sunday\n"
            "first,20261214,20261220,1,1,1,1,1,0,0\n"
            "second,20261221,20261227,1,1,1,1,1,1,0\n"
            "far,20261214,20261220,0,0,0,0,0,1,1\n"
        )
        result = self.filter_feed(self.files)
        trips = result["trips.txt"]
        self.assertEqual([(t["trip_id"], t["service_id"]) for t in trips],
                         [("1", "first"), ("2", "second"), ("3", "extra"), ("4", "second")])
        self.assertEqual(len({t["shape_id"] for t in trips[:3]}), 1)
        self.assertEqual([p["shape_pt_lat"] for p in result["shapes.txt"]], ["45.815", "44", "44", "44"])
        for name, field, removed in [
            ("calendar.txt", "service_id", "far"),
            ("calendar_dates.txt", "service_id", "far"),
            ("stop_times.txt", "trip_id", "5"),
        ]:
            rows = csv.DictReader(io.StringIO(self.files[name]))
            self.assertEqual(result[name], [r for r in rows if r[field] != removed])

    def test_dates_only_feed(self):
        self.files["calendar_dates.txt"] = self.files["calendar_dates.txt"].replace("18,2", "18,1")
        result = self.filter_feed(self.files)
        self.assertNotIn("calendar.txt", result)
        self.assertEqual([row["service_id"] for row in result["calendar_dates.txt"]],
                         ["first", "second", "extra"])


if __name__ == "__main__":
    unittest.main()
