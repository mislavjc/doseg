import unittest
from datetime import date, datetime, timezone
from unittest.mock import patch

import shadow_review as review
import shadow_transit as trial


MONDAY = date(2026, 12, 21)
NOW = datetime(2026, 12, 21, 14, tzinfo=timezone.utc)
SHA = "a" * 40


class ReviewTests(unittest.TestCase):
    def setUp(self):
        self.run_info = dict(id=1, head_sha=SHA, head_branch="ref", event="pull_request",
                             head_repository={"full_name": review.REPO}, conclusion="success")
        self.jobs = [dict(name=name, head_sha=SHA, conclusion="success") for name in review.CHECKS]

    def check(self):
        with patch.object(review, "api", side_effect=[
            {"workflow_runs": [self.run_info]}, {"jobs": self.jobs, "total_count": len(self.jobs)}
        ]):
            return review.checks(SHA, "pull_request", "ref", {})

    def test_only_exact_green_revision(self):
        self.assertFalse(self.check())
        self.jobs[0]["head_sha"] = "b" * 40
        self.assertTrue(self.check())
        self.jobs[0]["head_sha"] = SHA
        self.run_info["head_sha"] = "c" * 40
        self.assertTrue(self.check())

    def test_absent_and_blocked_ci(self):
        with patch.object(review, "api", return_value={"workflow_runs": []}):
            self.assertTrue(review.checks(SHA, "pull_request", "ref", {}))
        for result in (None, "skipped", "action_required", "cancelled", "failure"):
            self.jobs[0]["conclusion"] = result
            self.assertTrue(self.check())
        self.jobs.pop(0)
        self.assertTrue(self.check())

    def test_generated_paths_only(self):
        for path in ("public/linije/hero-8.png", "data/stanice/index.json", "data/linije/8.json"):
            self.assertTrue(review.GENERATED.fullmatch(path))
        for path in ("app/page.tsx", ".github/workflows/deploy.yml", "public/linije/hero-x.svg",
                     "data/linije/../other.json", "scripts/regen-data.sh", "data/gtfs/zet.zip"):
            self.assertFalse(review.GENERATED.fullmatch(path))

    def test_additional_blocking_status(self):
        with patch.object(review, "api", side_effect=[
            {"check_runs": self.jobs, "total_count": len(self.jobs)},
            {"statuses": [{"context": "external", "state": "pending"}],
             "total_count": 1, "state": "pending"}
        ]):
            self.assertTrue(review.contexts(SHA, {}))

    def test_tram_becomes_bus_and_weekend_becomes_weekday(self):
        dates = dict(radniDan="2026-12-22", subota="2026-12-26", nedjelja="2026-12-27")
        lines = dict(serviceDates=dates, lines=[dict(broj=str(i), mode="tram") for i in range(150)])
        stops = dict(serviceDates=dates, stops=[dict(slug=i) for i in range(1200)])
        baseline = {"lines": [dict(broj="8", mode="tram")]}
        self.assertFalse(review.pages(lines, stops, baseline, MONDAY, {}))
        dates["radniDan"] = "2026-12-26"
        lines["lines"][8]["mode"] = "bus"
        stops["stops"].pop()
        reasons = review.pages(lines, stops, baseline, MONDAY, {})
        self.assertIn("line 8: tram → bus", reasons)
        self.assertEqual(len(reasons), 3)


class ObservationTests(unittest.TestCase):
    def test_independent_audit_detects_missing_observation(self):
        green = [{"id": 1, "run_attempt": 1, "conclusion": "success"}]
        for shadow in ([], green):
            with patch.object(trial, "scheduled", side_effect=[green, green, shadow]), \
                    patch.object(trial, "run", return_value="on main"), \
                    patch.object(trial, "api", return_value={"artifacts": []}), \
                    self.assertRaisesRegex(SystemExit, trial.SHADOW):
                trial.audit(NOW)

    def test_missed_or_stale_job(self):
        job = dict(created_at="2026-12-20T13:37:00Z", head_sha=SHA, conclusion="success")
        for rows in ([], [job], [dict(job, created_at=NOW.isoformat(), head_sha="old")]):
            report = dict(runs={}, reasons=[])
            with patch.object(trial, "scheduled", return_value=rows):
                trial.recent("update-data.yml", NOW, SHA, report)
            self.assertTrue(report["reasons"])

    def observe(self, *, changed=True, live_error=False, service_error=False):
        active = ("zet", "rail")
        old = ("zet", "old") if changed else active

        def graph(job, today, report):
            report.update(graphFeeds=list(active), deployedFeeds=list(old))

        def official(tmp, job, today, report):
            if service_error:
                raise ValueError("bad ZIP")
            report.update(officialFeeds=active)
            return active

        def reviewed(main, feeds, today, refresh, evidence):
            evidence.update(files=50)
            return []

        live = dict(commit=SHA, discrepancies=["train missing"] if live_error else [], unknown=[])
        with patch.multiple(trial, run=lambda *_: SHA, inspect_live=lambda: live,
                            recent=lambda *_: True, graph=graph, manifest=lambda _: old,
                            official=official, review=reviewed, checks=lambda *_: [],
                            api=lambda _: {"sha": SHA}):
            return trial.observe(NOW, [])

    def test_green_changed_and_unchanged(self):
        self.assertEqual(self.observe()["decision"], "would publish")
        self.assertEqual(self.observe(changed=False)["decision"], "no changes")

    def test_train_disappears_and_last_known_good(self):
        good = self.observe(changed=False)
        report = self.observe(live_error=True)
        self.assertEqual(report["decision"], "hold")
        self.assertTrue(report["wouldRollback"])
        self.assertIsNone(report["lastKnownGood"])
        trial.decide(report, [good, self.observe()])
        self.assertEqual(report["lastKnownGood"]["commit"], SHA)

    def test_unknown_is_never_green(self):
        report = self.observe(service_error=True)
        self.assertEqual(report["decision"], "hold")
        self.assertIsNone(report["wouldRollback"])
        self.assertIn("bad ZIP", report["reasons"][0])
