import json
from datetime import date
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import time
import unittest
from unittest.mock import patch
from zipfile import ZipFile, ZipInfo

import gtfs_roll as roll
from zet_service import coverage


class RunwayTests(unittest.TestCase):
    def test_rail_and_unused_services_cannot_extend_zet(self):
        with tempfile.NamedTemporaryFile() as feed:
            with ZipFile(feed, "w") as z:
                z.writestr("routes.txt", "route_id,route_type\n8,0\n269,3\ntrain,2\n")
                z.writestr("trips.txt", "route_id,service_id\n8,tram\n269,bus\ntrain,rail\n")
                z.writestr("calendar.txt", "service_id,start_date,end_date,monday,tuesday,"
                           "wednesday,thursday,friday,saturday,sunday\n"
                           "rail,20270301,20271211,1,1,1,1,1,1,1\n"
                           "bus,20270301,20270401,1,1,1,1,1,1,1\n")
                z.writestr("calendar_dates.txt", "service_id,date,exception_type\n"
                           "tram,20270331,1\nbus,20270401,2\nunused,20271211,1\n")
            self.assertEqual(coverage(feed.name, date(2027, 3, 30))[0], date(2027, 3, 31))
            with self.assertRaisesRegex(SystemExit, "No ZET"):
                coverage(feed.name, date(2027, 4, 1))


class ReviewTests(unittest.TestCase):
    def setUp(self):
        self.feeds = roll.main_feeds()
        self.next = ("new", self.feeds[1])
        self.pr = dict(headRefName=roll.branch(*self.next), headRefOid="abc",
                       url="review", mergeable="MERGEABLE", isCrossRepository=False)

    def plan(self, feeds):
        with tempfile.NamedTemporaryFile() as output, patch.dict(os.environ, GITHUB_OUTPUT=output.name):
            roll.plan(feeds)
            return output.read().decode()

    @patch("gtfs_roll.gh")
    def test_unchanged(self, gh):
        self.assertIn("regenerate=false", self.plan(self.feeds))
        gh.assert_not_called()

    @patch("gtfs_roll.subprocess.check_output", return_value=b"")
    @patch("gtfs_roll.gh")
    def test_new_schedule_leaves_stale_pr_alone(self, gh, git):
        legacy = dict(self.pr, headRefName="update-gtfs-data", mergeable="CONFLICTING")
        gh.side_effect = [json.dumps([legacy]), "[]", "review", json.dumps([self.pr]),
                          '[{"status":"queued"}]']
        self.assertIn("regenerate=true", self.plan(self.next))
        roll.publish(self.pr["headRefName"], "2026-12-18", "2027-03-31", "91864")
        self.assertIn("Refresh transit data (2026-12-18)", gh.call_args_list[2].args)
        self.assertIn("abc", gh.call_args.args)

    @patch("gtfs_roll.gh")
    def test_existing_review_or_conflict(self, gh):
        gh.side_effect = [json.dumps([self.pr]), '[{"status":"completed","conclusion":"success"}]',
                          json.dumps([dict(self.pr, mergeable="CONFLICTING")])]
        self.assertIn("regenerate=false", self.plan(self.next))
        with self.assertRaisesRegex(SystemExit, "conflicts"):
            self.plan(self.next)

    @patch("gtfs_roll.gh", return_value="[]")
    def test_failed_creation_and_orphan_branch(self, gh):
        with patch("gtfs_roll.subprocess.check_output", return_value=b"refs/heads/orphan"):
            with self.assertRaisesRegex(SystemExit, "already exists"):
                self.plan(self.next)
        gh.side_effect = ["[]", subprocess.CalledProcessError(1, "gh")]
        with self.assertRaises(subprocess.CalledProcessError):
            roll.publish(self.pr["headRefName"], "today", "last", "trips")

    @patch("gtfs_roll.gh")
    def test_missing_or_blocked_ci(self, gh):
        for runs in ([], [{"status": "completed", "conclusion": "action_required"}],
                     [{"status": "completed", "conclusion": "failure"}]):
            gh.return_value = json.dumps(runs)
            with self.assertRaisesRegex(SystemExit, "CI"):
                roll.check_ci(self.pr)

    @patch("gtfs_roll.gh", return_value="[]")
    def test_watch_main_and_deployed_independently(self, gh):
        now = int(time.time())
        roll.watch(self.feeds, self.feeds, (0, 0))
        roll.watch(self.next, self.feeds, (now, 0))
        with self.assertRaisesRegex(SystemExit, "no open"):
            roll.watch(self.next, self.feeds, (now - 7201, 0))
        for live, deployed in [(self.next, self.feeds), (self.feeds, self.next)]:
            with self.assertRaisesRegex(SystemExit, "24h"):
                roll.watch(live, deployed, (now - 86401, now))


class GraphTests(unittest.TestCase):
    def test_filtered_change_noop_and_rollback(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "scripts").mkdir()
            (root / "data/gtfs").mkdir(parents=True)
            for name in ("refresh-gtfs.sh", "gtfs-content.py"):
                shutil.copy(Path(__file__).with_name(name), root / "scripts")
            (root / "scripts/filter-hzpp-gtfs.py").write_text(
                "import sys, shutil; shutil.copy('correct.zip', sys.argv[2])")
            for command, script in {"git": "echo main", "curl": "exit 0",
                                    "docker": 'echo rebuild >> log; test "$FAIL" != 1'}.items():
                (root / command).write_text("#!/bin/sh\n" + script + "\n")
                (root / command).chmod(0o755)
            rail = root / "data/gtfs/hzpp-zagreb.zip"
            (root / "data/gtfs/zet.zip").write_bytes(b"zet")
            with ZipFile(rail, "w") as z:
                z.writestr("calendar.txt", "old")
            with ZipFile(root / "correct.zip", "w") as z:
                z.writestr("calendar.txt", "new")
            env = dict(os.environ, GITHUB_SHA="main", REGEN_LOCK=str(root / "lock"),
                       PATH=f"{root}:{os.environ['PATH']}", ZET_SHA=roll.hashlib.sha256(b"zet").hexdigest(),
                       RAIL_SHA=subprocess.check_output(
                           ["python3", "scripts/gtfs-content.py", "correct.zip"], cwd=root, text=True).strip())
            cmd = ["bash", "scripts/refresh-gtfs.sh", "--sync"]
            self.assertNotEqual(subprocess.run(cmd, cwd=root, env=dict(env, FAIL="1")).returncode, 0)
            self.assertEqual(ZipFile(rail).read("calendar.txt"), b"old")
            subprocess.run(cmd, cwd=root, env=env, check=True)
            self.assertEqual(ZipFile(rail).read("calendar.txt"), b"new")
            with ZipFile(rail, "w") as z:
                z.writestr(ZipInfo("calendar.txt", (2026, 12, 18, 0, 0, 0)), "new")
            subprocess.run(cmd, cwd=root, env=env, check=True)
            self.assertEqual((root / "log").read_text().splitlines(), ["rebuild"] * 3)
