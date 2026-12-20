from datetime import date
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from zipfile import ZipFile

from shadow_service import inspect_service


def fixture(path, rail=False, *, exception="", reverse=False, night="24:10:00", mode="3"):
    with ZipFile(path, "w") as z:
        z.writestr("feed_info.txt", "feed_start_date\n20261219\n")
        z.writestr("calendar.txt", "service_id,start_date,end_date,monday,tuesday,wednesday,"
                   "thursday,friday,saturday,sunday\n"
                   f"s,202612{18 if rail else 19},20261222,1,1,1,1,1,1,1\n")
        z.writestr("calendar_dates.txt", "service_id,date,exception_type\n" + exception)
        z.writestr("routes.txt", "route_id,route_short_name,route_type\n" +
                   ("r,,2\n" if rail else f"a,8,0\nb,35,0\nc,269,{mode}\n"))
        z.writestr("trips.txt", "trip_id,route_id,service_id\n" +
                   ("t,r,s\n" if rail else "x,a,s\ny,b,s\nz,c,s\n"))
        z.writestr("stops.txt", "stop_id,stop_name\n" +
                   ("1,Zagreb Glavni kolodvor\n2,Sesvete\n" if rail else
                    "1,Mihaljevac\n2,Kamenarka\n3,Kvaternikov trg\n4,Borongaj\n5,Iver\n"))
        z.writestr("stop_times.txt", "trip_id,stop_sequence,stop_id,departure_time,arrival_time\n" +
                   (f"t,10,2,,10:30:00\nt,{11 if reverse else 9},1,9:55:00,\n" if rail else
                    "x,1,1,06:00:00,\nx,2,2,,06:20:00\n"
                    f"y,1,3,{night},\ny,2,2,,24:30:00\n"
                    "z,1,4,07:00:00,\nz,2,5,,07:45:00\n"))


class ShadowServiceTests(unittest.TestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.zet, self.rail = [Path(folder.name) / name for name in ("zet.zip", "rail.zip")]
        fixture(self.zet)
        fixture(self.rail, True)

    def inspect(self, day=18):
        return inspect_service(self.zet, self.rail, date(2026, 12, day))

    def test_future_weekend_and_weekday(self):
        report = self.inspect()
        self.assertEqual(report["reasons"], [])
        self.assertEqual(report["effective"], "2026-12-19")
        self.assertEqual(list(report["days"]), ["2026-12-19", "2026-12-21"])
        monday = report["days"]["2026-12-21"]
        self.assertEqual(monday["trips"], {"tram": 2, "bus": 1, "train": 1})
        self.assertEqual(monday["journeys"]["35"]["departure"], "24:10:00")
        self.assertEqual(monday["journeys"]["train"]["arrival"], "10:30:00")

    def test_active_uses_today_and_applies_exceptions(self):
        fixture(self.rail, True, exception="s,20261221,2\n")
        report = self.inspect(21)
        self.assertEqual(list(report["days"]), ["2026-12-21"])
        self.assertEqual(report["effective"], "2026-12-19")
        self.assertIn("Sesvete", report["reasons"][0])

    def test_wrong_mode_reverse_sequence_and_backwards_time_fail(self):
        fixture(self.rail, True, reverse=True)
        fixture(self.zet, night="24:40:00", mode="0")
        report = self.inspect(21)
        self.assertEqual(len(report["reasons"]), 3)
        self.assertEqual(list(report["days"]["2026-12-21"]["journeys"]), ["8"])

    def test_expired_or_malformed_feed_fails(self):
        self.assertTrue(self.inspect(23)["reasons"])
        self.rail.write_bytes(b"bad zip")
        self.assertIn("BadZipFile", self.inspect()["reasons"][0])
