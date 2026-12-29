from datetime import timedelta
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from gtfs_roll import ZAGREB, datetime
from watch_health import problems
from watch_suspensions import due

SCRIPT = Path(__file__).with_name("watch_health.py")


def health(stale, up=90_000, trips=0, **feed):
    return {"status": "ok", "upSec": up, "gtfsRt": {"tripCount": trips, "staleSec": stale},
            "feed": {"serviceDate": datetime.now(ZAGREB).date().isoformat(),
                     "fallback": False, "runwayDays": 93, **feed}}


class SuspensionTests(unittest.TestCase):
    def test_open_ended_entries_are_due_from_their_review_date(self):
        entries = [{"lines": [{"broj": "128"}], "first": "2026-12-05", "last": None, "review": "2027-01-07",
                    "source": "https://x"},
                   {"lines": [{"broj": "236"}], "first": "2026-12-24", "last": "2027-01-05", "source": "https://x"}]
        self.assertEqual(due(entries, "2027-01-06"), [])
        self.assertEqual(len(due(entries, "2027-01-07")), 1)
        self.assertIn("line 128", due(entries, "2027-02-01")[0])


class LiveDataTests(unittest.TestCase):
    def test_recent_fetches_pass_even_without_trips_at_night(self):
        self.assertEqual(problems(health(12, trips=372), "0", "28"), [])
        self.assertEqual(problems(health(12, trips=0), "0", "28"), [])
        self.assertEqual(problems(health(3600), "0", "28"), [])

    def test_no_fetch_since_a_restart_alerts_after_startup(self):
        self.assertEqual(problems(health(None, up=600), "28", "28"), [])
        self.assertEqual(problems(health(None, up=601), "28", "28"),
                         ["no live vehicle data fetched since isochrone started 10 min ago: neither ZET (curl 28) nor "
                          "the relay (curl 28) can be fetched from the server; restarting will not help"])

    def test_no_fetch_with_unknown_uptime_alerts(self):
        old = health(None)
        del old["upSec"]
        self.assertIn("since isochrone started:", problems(old, "28", "28")[0])

    def test_fetches_that_stopped_alert_and_name_the_cause(self):
        self.assertIn("for 60 min: neither ZET (curl 28) nor the relay", problems(health(3601, trips=372), "28", "28")[0])
        self.assertIn("ZET answers the server", problems(health(13718, trips=372), "0", "28")[0])
        self.assertIn("the relay answers the server", problems(health(None), "28", "0")[0])

    def test_other_breaches_are_still_reported(self):
        found = problems({**health(None, fallback=True, runwayDays=None), "status": "bad"}, "28", "28")
        self.assertEqual(len(found), 4)

    def test_a_service_day_older_than_yesterday_alerts(self):
        today = datetime.now(ZAGREB).date()
        for late in range(5):
            found = problems(health(12, serviceDate=str(today - timedelta(days=late))), "0", "28")
            self.assertEqual(len(found), late > 1, late)

    def run_script(self, body, zet):
        with tempfile.NamedTemporaryFile() as output:
            run = subprocess.run([sys.executable, str(SCRIPT)], capture_output=True, text=True,
                                 env={**os.environ, "GITHUB_OUTPUT": output.name,
                                      "PROBE": f"ZET service through 2027-03-31\nHEALTH {json.dumps(body)}\nZET_RT {zet}\nRELAY 28"})
            return run, output.read().decode()

    def test_the_watchdog_step_fails_and_passes_the_reason_to_the_issue(self):
        run, output = self.run_script(health(None), "28")
        self.assertEqual(run.returncode, 1)
        self.assertIn("::error::no live vehicle data", run.stderr)
        self.assertTrue(output.startswith("problems=no live vehicle data"))
        run, output = self.run_script(health(5), "0")
        self.assertEqual((run.returncode, output), (0, ""))

    def test_living_on_the_relay_is_a_warning_not_a_failure(self):
        body = health(5, trips=543)
        body["gtfsRt"]["source"] = "relay"
        run, output = self.run_script(body, "28")
        self.assertEqual((run.returncode, output), (0, ""))
        self.assertIn("::warning::Live vehicle data is coming through the relay", run.stdout)
        self.assertIn("curl 28", run.stdout)
        body["gtfsRt"]["source"] = "direct"
        self.assertNotIn("::warning::", self.run_script(body, "0")[0].stdout)

    def test_missing_live_data_never_fails_the_service_check_refreshes_and_generation_use(self):
        run = subprocess.run([sys.executable, str(SCRIPT.with_name("gtfs_roll.py")), "service"],
                             input=json.dumps(health(None)), text=True)
        self.assertEqual(run.returncode, 0)


if __name__ == "__main__":
    unittest.main()
