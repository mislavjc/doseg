import contextlib
import importlib.util
import io
import json
import os
import tempfile
import unittest
from datetime import date, timedelta
from pathlib import Path
from zipfile import ZipFile

spec = importlib.util.spec_from_file_location("gate", Path(__file__).with_name("regen-data-gate.py"))
gate = importlib.util.module_from_spec(spec)
spec.loader.exec_module(gate)

HOLIDAY = {"1224": "eve", "1225": "christmas", "1226": "christmas", "1231": "eve", "0101": "sun",
           "0102": "holiday-sat", "0105": "eve", "0106": "sun", "0328": "easter", "0329": "sun"}


def service(day):
    """ZET's feed 000400: ordinary weekdays pause from Dec 24 to Jan 6."""
    if special := HOLIDAY.get(f"{day:%m%d}"):
        return special
    if day.weekday() >= 5:
        return ("sat", "sun")[day.weekday() - 5]
    return "school-holiday" if date(2026, 12, 28) <= day <= date(2027, 1, 5) else "ordinary"


class ServiceDateTests(unittest.TestCase):
    def setUp(self):
        self.addCleanup(os.chdir, os.getcwd())
        root = tempfile.TemporaryDirectory()
        self.addCleanup(root.cleanup)
        os.chdir(root.name)
        for name in ("gtfs", "linije", "stanice"):
            Path("data", name).mkdir(parents=True)
        days = [date(2026, 12, 21) + timedelta(days=n) for n in range(101)]
        with ZipFile("data/gtfs/zet.zip", "w") as z:
            z.writestr("routes.txt", "route_id,route_type\n31,0\n")
            z.writestr("trips.txt", "route_id,service_id\n" +
                       "".join(f"31,{s}\n" for s in sorted({service(d) for d in days})))
            z.writestr("calendar_dates.txt", "service_id,date,exception_type\n" +
                       "".join(f"{service(d)},{d:%Y%m%d},1\n" for d in days))

    def check(self, generated="2026-12-28", scores=None, stops=None, **changed):
        dates = {"radniDan": "2027-01-07", "subota": "2027-01-09", "nedjelja": "2027-01-10"} | changed
        for name, value in (("linije", dates), ("stanice", stops or dates)):
            Path(f"data/{name}/index.json").write_text(
                json.dumps({"generatedAt": f"{generated}T00:00:00.000Z", "serviceDates": value}))
        Path("data/district-scores-monday.json").write_text(
            json.dumps({"generatedAt": f"{generated}T00:00:00.000Z", "serviceDate": scores or "2027-01-11"}))
        gate.check_service_dates()

    def refuses(self, message, **kwargs):
        err = io.StringIO()
        with contextlib.redirect_stderr(err), self.assertRaises(SystemExit):
            self.check(**kwargs)
        self.assertIn(message, err.getvalue())

    def test_ordinary_dates_pass(self):
        self.check()
        self.check(generated="2026-12-24")

    def test_holidays_eves_and_school_holidays_are_refused(self):
        for day in ("2026-12-24", "2026-12-25", "2026-12-29", "2026-12-31", "2027-01-05", "2027-01-06"):
            with self.subTest(day):
                self.refuses("not the ordinary one", radniDan=day)
        self.refuses("not the ordinary one", subota="2026-12-26")
        self.refuses("not the ordinary one", nedjelja="2027-03-28")

    def test_stop_index_and_district_scores_are_checked_too(self):
        stops = {"radniDan": "2027-01-05", "subota": "2027-01-09", "nedjelja": "2027-01-10"}
        self.refuses("data/stanice/index.json", stops=stops)
        self.refuses("district-scores-monday", scores="2026-12-28")

    def test_wrong_day_type_missing_date_and_expired_feed_are_refused(self):
        self.refuses("no ZET service", radniDan="2027-01-09")
        self.refuses("no ZET service", subota="")
        self.refuses("no ZET service", radniDan="2027-04-06")

    def test_feed_running_out_still_judges_a_full_window(self):
        self.check(generated="2027-03-27", radniDan="2027-03-30", nedjelja="2027-03-21")
        self.refuses("not the ordinary one", generated="2027-03-27", nedjelja="2027-03-28")

    def check_special(self, first="2026-12-21", **changed):
        table = {"sun": "nedjelja", "sat": "subota", "ordinary": "radniDan"}
        names = ["eve", "christmas", "holiday-sat", "school-holiday", "easter"]
        dates = {}
        for n in range(101):
            day = date(2026, 12, 21) + timedelta(days=n)
            key = table.get(service(day)) or str(names.index(service(day)))
            if key != {5: "subota", 6: "nedjelja"}.get(day.weekday(), "radniDan"):
                dates[day.isoformat()] = key
        dates |= changed.get("dates", {})
        rows = lambda minute: [[{"hour": 5, "minutes": [minute]}]]
        Path("data/linije/index.json").write_text(
            json.dumps({"feedDates": {"first": first, "last": "2027-03-31"}, "lines": [{"broj": "31"}]}))
        Path("data/linije/31.json").write_text(json.dumps({
            "timetable": {"radniDan": rows(0), "subota": rows(1), "nedjelja": rows(2)},
            "specialDays": {"dates": dates, "variants": changed.get("variants", [rows(n + 3) for n in range(5)])}}))
        gate.check_special_days()

    def refuses_special(self, message, **kwargs):
        err = io.StringIO()
        with contextlib.redirect_stderr(err), self.assertRaises(SystemExit):
            self.check_special(**kwargs)
        self.assertIn(message, err.getvalue())

    def test_special_days_must_match_the_feeds_calendar(self):
        self.check_special()
        self.refuses_special("are not the feed's", first="2026-12-14")
        self.refuses_special("same services", dates={"2026-12-29": "radniDan"})
        self.refuses_special("unknown table", dates={"2026-12-29": "9"})
        self.refuses_special("no line page has departures on 2026-12-24", variants=[[[]]] * 5)

    def check_times(self, days=101, trips=1, digits=None, **changed):
        times = {"stops": ["A", "B", "C"], "patterns": ["0:0 1 2"], "runs": ["0:3 4"],
                 "tables": ["0:300" + " 0" * (trips - 1)], "days": digits or "0" * days} | changed
        rows = [[{"hour": 5, "minutes": [0]}]]
        Path("data/linije/index.json").write_text(json.dumps({"lines": [{"broj": "31"}]}))
        Path("data/linije/31.json").write_text(json.dumps({
            "timetable": {"radniDan": rows, "subota": rows, "nedjelja": rows},
            "specialDays": {"dates": {}, "variants": []}, "stopTimes": times}))
        gate.check_stop_times()

    def refuses_times(self, message, **kwargs):
        err = io.StringIO()
        with contextlib.redirect_stderr(err), self.assertRaises(SystemExit):
            self.check_times(**kwargs)
        self.assertIn(message, err.getvalue())

    def test_a_night_trip_does_not_start_a_stops_day(self):
        def pages(*times):
            for n, (first, last) in enumerate(times):
                Path(f"data/stanice/{n}.json").write_text(
                    json.dumps({"slug": str(n), "firstDeparture": first, "lastDeparture": last}))
            return [f"{n}.json" for n in range(len(times))]

        gate.check_stop_days(pages(("3:00", "2:59"), ("4:17", "0:24"), ("0:00", "0:00")))
        err = io.StringIO()
        with contextlib.redirect_stderr(err), self.assertRaises(SystemExit):
            gate.check_stop_days(pages(("4:17", "0:24"), ("0:30", "1:30")))
        self.assertIn("1 stops start their day before 3:00, first: 1 (0:30 to 1:30)", err.getvalue())

    def test_stop_times_must_cover_the_feed(self):
        self.check_times()
        self.refuses_times("cover 100 days, the feed 101", days=100)
        self.refuses_times("unknown stopTimes table 1", digits="0" * 100 + "1")
        self.refuses_times("does not reach every stop", runs=["0:3"])
        self.refuses_times("cannot be read", patterns=["0:0 1 7"])
        self.refuses_times("lack terminal departures", tables=["0:301"])
        self.refuses_times("hold 2 trips on 2026-12-21, the feed 1", trips=2)


if __name__ == "__main__":
    unittest.main()
