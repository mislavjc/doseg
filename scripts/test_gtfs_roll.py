import json
from datetime import date, datetime, timedelta
import os
from pathlib import Path
import runpy
import shutil
import subprocess
import tempfile
import unittest
from unittest.mock import patch
from zipfile import ZipFile, ZipInfo
from zoneinfo import ZoneInfo

import gtfs_roll as roll
from zet_service import coverage, handoff


def zet_fixture(path, start, end, declared=None):
    with ZipFile(path, "w") as z:
        z.writestr("routes.txt", "route_id,route_type\n8,0\n")
        z.writestr("trips.txt", "route_id,service_id\n8,tram\n")
        z.writestr("calendar.txt", "service_id,start_date,end_date,monday,tuesday,"
                   "wednesday,thursday,friday,saturday,sunday\n"
                   f"tram,{start:%Y%m%d},{end:%Y%m%d},1,1,1,1,1,1,1\n")
        if declared:
            z.writestr("feed_info.txt", f"feed_start_date\n{declared:%Y%m%d}\n")


class RunwayTests(unittest.TestCase):
    def test_active_rail_requires_a_local_call_and_applies_exceptions(self):
        count = runpy.run_path(str(Path(__file__).with_name("filter-hzpp-gtfs.py")))["active_trains"]
        today = date(2026, 12, 19)
        calendar = [dict(service_id="weekend", start_date="20261219", end_date="20261220", saturday="1")]
        routes = [dict(route_id="r", route_type="2"), dict(route_id="b", route_type="3")]
        trips = [dict(trip_id="local", route_id="r", service_id="weekend"),
                 dict(trip_id="remote", route_id="r", service_id="extra"),
                 dict(trip_id="bus", route_id="b", service_id="extra")]
        exceptions = [dict(service_id="extra", exception_type="1", date="20261219")]
        local = {"local", "bus"}
        self.assertEqual(count(today, calendar, exceptions, routes, trips, local), 1)
        exceptions.append(dict(service_id="weekend", exception_type="2", date="20261219"))
        self.assertEqual(count(today, calendar, exceptions, routes, trips, local), 0)
        self.assertEqual(count(today, [], exceptions, routes, trips, {"remote"}), 1)

    def test_handoff_uses_zagreb_service_date_not_publication_date(self):
        start, end = date(2026, 12, 21), date(2027, 3, 31)
        with tempfile.NamedTemporaryFile() as feed:
            zet_fixture(feed.name, start, end, start)
            for day in (18, 19, 20):
                today = date(2026, 12, day)
                self.assertEqual(handoff(feed.name, today, True), (start, end, 1))
                with self.assertRaisesRegex(SystemExit, "not valid"):
                    coverage(feed.name, today)
            self.assertEqual(coverage(feed.name, start), (end, 1))
            self.assertEqual(handoff(feed.name, start, True), (start, end, 1))

    def test_missing_or_conflicting_start_and_service_gap_fail_closed(self):
        today, start = date(2026, 12, 18), date(2026, 12, 21)
        with tempfile.NamedTemporaryFile() as feed:
            for declared in (None, today, date(2026, 12, 20)):
                zet_fixture(feed.name, start, start, declared)
                with self.assertRaises(SystemExit):
                    handoff(feed.name, today, True)
            zet_fixture(feed.name, today, date(2026, 12, 19))
            with self.assertRaisesRegex(SystemExit, "Cannot bridge"):
                coverage(feed.name, today, start)
            zet_fixture(feed.name, today, date(2026, 12, 20))
            self.assertEqual(coverage(feed.name, today, start)[0], date(2026, 12, 20))
            with self.assertRaisesRegex(SystemExit, "Cannot bridge"):
                coverage(feed.name, today, today)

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

    def plan(self, feeds, defer_until=None):
        with tempfile.NamedTemporaryFile() as output, patch.dict(os.environ, GITHUB_OUTPUT=output.name):
            roll.plan(feeds, defer_until)
            return output.read().decode()

    @patch("gtfs_roll.gh")
    def test_future_restricts_sync_to_committed_inputs(self, gh):
        result = self.plan(self.next, "20261221")
        self.assertIn(f"zet_sha={self.feeds[0]}", result)
        self.assertIn("regenerate=false", result)
        with self.assertRaisesRegex(SystemExit, "requires HŽPP"):
            self.plan(("future", "unpublished"), "20261221")
        gh.assert_not_called()

    @patch("gtfs_roll.subprocess.check_output", return_value=b"")
    @patch("gtfs_roll.gh")
    def test_validated_rail_roll_uses_active_zet_and_its_own_review(self, gh, git):
        head = roll.branch(self.feeds[0], "rail")
        pr = dict(self.pr, headRefName=head)
        gh.side_effect = ["[]", "[]", "review", json.dumps([pr]), '[{"status":"queued"}]']
        with tempfile.NamedTemporaryFile() as output, patch.dict(os.environ, GITHUB_OUTPUT=output.name):
            roll.plan(("future", "rail"), "20261221", 250)
            result = output.read().decode()
        self.assertIn(f"zet_sha={self.feeds[0]}", result)
        self.assertIn(f"branch={head}", result)
        self.assertIn("regenerate=true", result)
        roll.publish(head, "2026-12-18", "2027-03-31", "108575", "20261221", "250")
        body = gh.call_args_list[2].args[-1]
        self.assertIn("250 active trains", body)
        self.assertIn("20261221", body)
        self.assertNotIn("108575", body)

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

    @patch("gtfs_roll.time.sleep")
    @patch("gtfs_roll.gh")
    def test_blocked_or_missing_ci_is_dispatched_once_on_the_review_branch(self, gh, sleep):
        blocked = {"status": "completed", "conclusion": "action_required", "event": "pull_request"}
        for before in ([], [blocked]):
            gh.reset_mock()
            gh.side_effect = [json.dumps(before), "", json.dumps(before),
                              json.dumps([{"status": "queued", "event": "workflow_dispatch"}, *before])]
            roll.check_ci(self.pr, attempts=7, dispatch=True)
            self.assertEqual([call.args for call in gh.call_args_list if call.args[0] == "workflow"],
                             [("workflow", "run", "ci.yml", "--ref", self.pr["headRefName"])])
            self.assertEqual(gh.call_args.args[-2:], ("--commit", "abc"))
        gh.reset_mock()
        gh.side_effect = lambda *args: "" if args[0] == "workflow" else json.dumps([blocked])
        with self.assertRaisesRegex(SystemExit, "blocked or missing"):
            roll.check_ci(self.pr, attempts=7, dispatch=True)
        self.assertEqual(sum(call.args[0] == "workflow" for call in gh.call_args_list), 1)

    @patch("gtfs_roll.gh")
    def test_refused_dispatch_and_failed_ci_stop_the_review(self, gh):
        gh.side_effect = ["[]", subprocess.CalledProcessError(1, "gh")]
        with self.assertRaisesRegex(SystemExit, "Could not dispatch CI"):
            roll.check_ci(self.pr, attempts=7, dispatch=True)
        gh.reset_mock()
        gh.side_effect = ['[{"status":"completed","conclusion":"failure","event":"workflow_dispatch"},'
                          '{"status":"completed","conclusion":"action_required"}]']
        with self.assertRaisesRegex(SystemExit, "CI failed"):
            roll.check_ci(self.pr, attempts=7, dispatch=True)
        self.assertEqual(gh.call_count, 1)

    @patch("gtfs_roll.time.time", return_value=datetime(2026, 12, 23, 12, tzinfo=roll.ZAGREB).timestamp())
    @patch("gtfs_roll.gh")
    def test_watch_accepts_dispatched_ci_without_dispatching(self, gh, clock):
        blocked = {"status": "completed", "conclusion": "action_required"}
        passed = {"status": "completed", "conclusion": "success", "event": "workflow_dispatch"}
        gh.side_effect = [json.dumps([self.pr]), json.dumps([passed, blocked])]
        roll.watch(self.next, self.feeds, (clock(), 0))
        gh.side_effect = [json.dumps([self.pr]), json.dumps([blocked])]
        with self.assertRaisesRegex(SystemExit, "blocked or missing"):
            roll.watch(self.next, self.feeds, (clock(), 0))
        self.assertNotIn("workflow", [call.args[0] for call in gh.call_args_list])

    @patch("gtfs_roll.gh")
    def test_routing_sync_never_waits_for_review_or_ci(self, gh):
        with tempfile.NamedTemporaryFile() as output, patch.dict(os.environ, GITHUB_OUTPUT=output.name):
            roll.select(self.next)
            self.assertEqual(output.read().decode(), "zet_sha=new\n")
        gh.assert_not_called()
        workflow = (Path(__file__).parents[1] / ".github/workflows/update-data.yml").read_text()
        steps = [workflow.index(step) for step in ("gtfs_roll.py select", "refresh-gtfs.sh --sync",
                                                   "gtfs_roll.py plan", "gtfs_roll.py publish")]
        self.assertEqual(steps, sorted(steps))

    @patch("gtfs_roll.gh", return_value="[]")
    @patch("gtfs_roll.time.time", return_value=datetime(2026, 12, 23, 12, tzinfo=roll.ZAGREB).timestamp())
    def test_watch_main_and_deployed_independently(self, clock, gh):
        now = clock()
        roll.watch(self.feeds, self.feeds, (0, 0))
        roll.watch(self.next, self.feeds, (now, 0))
        with self.assertRaisesRegex(SystemExit, "no open"):
            roll.watch(self.next, self.feeds, (now - 7201, 0))
        for live, deployed in [(self.next, self.feeds), (self.feeds, self.next)]:
            with self.assertRaisesRegex(SystemExit, "24h"):
                roll.watch(live, deployed, (now - 86401, now))

    def test_routing_must_agree_once_the_pages_are_published(self):
        roll.check_routing(self.feeds, self.feeds, self.feeds)
        roll.check_routing(self.feeds, self.next, self.feeds)
        roll.check_routing(self.next, self.next, self.feeds)
        with self.assertRaisesRegex(SystemExit, "routing serves"):
            roll.check_routing(self.next, self.feeds, self.feeds)

    def test_watch_reads_both_probe_lines(self):
        zet, rail = self.feeds
        archive = next(row.split()[0] for row in roll.committed("checksums.sha256").splitlines()
                       if row.endswith("  hzpp-zagreb.zip"))
        def watch(live):
            probe = f"ROUTING {live} {rail}\nGTFS {zet} {rail} {zet} {archive} 0 0"
            return subprocess.run(["python3", "scripts/gtfs_roll.py", "watch"], env={**os.environ, "PROBE": probe},
                                  cwd=Path(__file__).parents[1], capture_output=True).returncode
        self.assertEqual(watch(zet), 0)
        self.assertNotEqual(watch("older"), 0)

    @patch("gtfs_roll.subprocess.check_output", return_value=b"")
    @patch("gtfs_roll.gh", return_value="[]")
    def test_weekend_rail_then_monday_review(self, gh, git):
        saturday = datetime(2026, 12, 19, 5, tzinfo=roll.ZAGREB).timestamp()
        monday = datetime(2026, 12, 21, 4, 23, tzinfo=roll.ZAGREB).timestamp()
        live = (self.feeds[0], "rail")
        with tempfile.NamedTemporaryFile() as output, patch.dict(os.environ, GITHUB_OUTPUT=output.name):
            roll.plan(("future", "rail"), "20261221", 250)
            weekend = output.read().decode()
        self.assertIn(f"branch={roll.branch(*live)}", weekend)
        with patch("gtfs_roll.time.time") as clock:
            clock.return_value = monday - 3600
            roll.watch(live, self.feeds, (0, saturday))
            with self.assertRaisesRegex(SystemExit, "24h"):
                roll.watch(live, (live[0], "older"), (0, saturday))
            clock.return_value = monday + 7200
            with self.assertRaisesRegex(SystemExit, "no open"):
                roll.watch(live, self.feeds, (0, saturday))
            clock.return_value = monday + 86400
            with self.assertRaisesRegex(SystemExit, "24h"):
                roll.watch(live, self.feeds, (0, saturday))
        self.assertEqual(self.plan(live), weekend)
        self.assertIn("regenerate=true", weekend)
        self.assertIn(f"branch={roll.branch('future', 'rail')}", self.plan(("future", "rail")))


class GraphTests(unittest.TestCase):
    def test_filtered_change_noop_and_rollback(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "scripts").mkdir()
            (root / "data/gtfs").mkdir(parents=True)
            for name in ("refresh-gtfs.sh", "gtfs-content.py", "zet_service.py", "gtfs_roll.py"):
                shutil.copy(Path(__file__).with_name(name), root / "scripts")
            (root / "scripts/filter-hzpp-gtfs.py").write_text(
                "import sys, shutil; shutil.copy('correct.zip', sys.argv[2])")
            docker = """
if [ "$2" = exec ]; then
  cat health
elif [ "$4" = --no-deps ]; then
  echo "$@" >> rollover
  cp today health
elif [ "$2" = rm ]; then
  exit 0
else
  echo rebuild >> log
  test "$FAIL" != 1
fi"""
            for command, script in {"git": "echo main", "curl": "exit 0", "docker": docker}.items():
                (root / command).write_text("#!/bin/sh\n" + script + "\n")
                (root / command).chmod(0o755)
            rail = root / "data/gtfs/hzpp-zagreb.zip"
            zet = root / "data/gtfs/zet.zip"
            today = datetime.now(ZoneInfo("Europe/Zagreb")).date()
            health = dict(status="ok", feed=dict(serviceDate=str(today), fallback=False))
            (root / "today").write_text(json.dumps(health))
            (root / "health").write_text(json.dumps(health))
            zet_fixture(zet, today, today + timedelta(days=20))
            with ZipFile(rail, "w") as z:
                z.writestr("calendar.txt", "old")
            with ZipFile(root / "correct.zip", "w") as z:
                z.writestr("calendar.txt", "new")
            env = dict(os.environ, GITHUB_SHA="main", REGEN_LOCK=str(root / "lock"),
                       PATH=f"{root}:{os.environ['PATH']}", ZET_SHA=roll.hashlib.sha256(zet.read_bytes()).hexdigest(),
                       RAIL_SHA=subprocess.check_output(
                           ["python3", "scripts/gtfs-content.py", "correct.zip"], cwd=root, text=True).strip())
            cmd = ["bash", "scripts/refresh-gtfs.sh", "--sync"]
            env["DEFER_UNTIL"] = (today + timedelta(days=3)).strftime("%Y%m%d")
            for override in (dict(ZET_SHA="0" * 64),
                             dict(DEFER_UNTIL=(today + timedelta(days=30)).strftime("%Y%m%d"))):
                self.assertNotEqual(subprocess.run(cmd, cwd=root, env=dict(env, **override)).returncode, 0)
                self.assertFalse((root / "log").exists())
                self.assertEqual(ZipFile(rail).read("calendar.txt"), b"old")
            self.assertNotEqual(subprocess.run(cmd, cwd=root, env=dict(env, FAIL="1")).returncode, 0)
            self.assertEqual(ZipFile(rail).read("calendar.txt"), b"old")
            subprocess.run(cmd, cwd=root, env=env, check=True)
            self.assertEqual(ZipFile(rail).read("calendar.txt"), b"new")
            with ZipFile(rail, "w") as z:
                z.writestr(ZipInfo("calendar.txt", (2026, 12, 18, 0, 0, 0)), "new")
            subprocess.run(cmd, cwd=root, env=env, check=True)
            del env["DEFER_UNTIL"]
            subprocess.run(cmd, cwd=root, env=env, check=True)
            self.assertEqual((root / "log").read_text().splitlines(), ["rebuild"] * 3)
            self.assertEqual(roll.hashlib.sha256(zet.read_bytes()).hexdigest(), env["ZET_SHA"])
            self.assertFalse((root / "rollover").exists())
            health["feed"]["serviceDate"] = str(today - timedelta(days=2))
            (root / "health").write_text(json.dumps(health))
            subprocess.run(cmd, cwd=root, env=env, check=True)
            self.assertTrue((root / "rollover").read_text().strip().endswith(" isochrone"))
            self.assertEqual((root / "log").read_text().splitlines(), ["rebuild"] * 3)
            with ZipFile(rail, "w") as z:
                z.writestr("calendar.txt", "previous")
            health["feed"].update(serviceDate=str(today), fallback=True)
            (root / "health").write_text(json.dumps(health))
            self.assertNotEqual(subprocess.run(cmd, cwd=root, env=env).returncode, 0)
            self.assertEqual(ZipFile(rail).read("calendar.txt"), b"previous")
            self.assertEqual((root / "log").read_text().splitlines(), ["rebuild"] * 5)


class OutageTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        (self.root / "scripts").mkdir()
        (self.root / "data/gtfs").mkdir(parents=True)
        for name in ("refresh-gtfs.sh", "gtfs-content.py", "zet_service.py", "gtfs_roll.py", "fetch_zet.py"):
            shutil.copy(Path(__file__).with_name(name), self.root / "scripts")
        docker = 'if [ "$2" = exec ]; then cat health; else echo "$@" >> restarts; cp after health; fi'
        curl = 'echo "$@" >> downloads\necho partial > data/gtfs/zet.zip.new\nexit 28'
        for command, script in {"git": "echo main", "curl": curl, "docker": docker}.items():
            (self.root / command).write_text("#!/bin/sh\n" + script + "\n")
            (self.root / command).chmod(0o755)
        self.today = datetime.now(ZoneInfo("Europe/Zagreb")).date()
        self.zet = self.root / "data/gtfs/zet.zip"
        zet_fixture(self.zet, self.today - timedelta(days=9), self.today + timedelta(days=20))
        self.held = self.zet.read_bytes()
        self.health("health", self.today - timedelta(days=3))
        self.health("after", self.today)

    def health(self, name, day, fallback=False):
        (self.root / name).write_text(json.dumps(
            dict(status="ok", feed=dict(serviceDate=str(day), fallback=fallback))))

    def sync(self, **env):
        env = {**os.environ, "GITHUB_SHA": "main", "REGEN_LOCK": str(self.root / "lock"),
               "PATH": f"{self.root}:{os.environ['PATH']}", **env}
        code = subprocess.run(["bash", "scripts/refresh-gtfs.sh", "--sync"], cwd=self.root, env=env).returncode
        self.assertEqual(self.zet.read_bytes(), self.held)
        self.assertFalse((self.root / "data/gtfs/zet.zip.new").exists())
        return code

    def restarts(self):
        path = self.root / "restarts"
        return path.read_text().splitlines() if path.exists() else []

    def test_runner_outage_rolls_only_the_service_day(self):
        self.assertEqual(self.sync(ZET_UNREACHABLE="true", ZET_SHA="", RAIL_SHA=""), 0)
        self.assertEqual(len(self.restarts()), 1)
        self.assertIn("--no-deps", self.restarts()[0])
        self.assertTrue(self.restarts()[0].endswith(" isochrone"))
        self.assertEqual(self.sync(ZET_UNREACHABLE="true"), 0)
        self.assertEqual(len(self.restarts()), 1)
        self.assertFalse((self.root / "downloads").exists())

    def test_outage_refuses_an_expired_feed_or_another_revision(self):
        self.assertNotEqual(self.sync(ZET_UNREACHABLE="true", GITHUB_SHA="other"), 0)
        zet_fixture(self.zet, self.today - timedelta(days=9), self.today - timedelta(days=1))
        self.held = self.zet.read_bytes()
        self.assertNotEqual(self.sync(ZET_UNREACHABLE="true"), 0)
        self.assertEqual(self.restarts(), [])

    def test_outage_fails_when_the_day_does_not_roll(self):
        for day, fallback in ((self.today - timedelta(days=3), False), (self.today, True)):
            self.health("after", day, fallback)
            self.assertNotEqual(self.sync(ZET_UNREACHABLE="true"), 0)

    def test_server_outage_rolls_the_day_then_fails(self):
        self.assertNotEqual(self.sync(ZET_UNREACHABLE="false", ZET_SHA="0" * 64, RAIL_SHA="new"), 0)
        self.assertEqual(len(self.restarts()), 1)
        self.assertIn("--no-deps", self.restarts()[0])
        self.assertEqual(json.loads((self.root / "health").read_text())["feed"]["serviceDate"], str(self.today))
        self.assertIn("--connect-timeout 10", (self.root / "downloads").read_text())
