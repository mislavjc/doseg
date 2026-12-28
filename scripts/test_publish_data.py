import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

import gtfs_roll as roll
import publish_data as publish

FEEDS = ("zet-new", "rail-new")
LIVE = "a" * 40
MERGED = "b" * 40
GREEN = {"status": "completed", "conclusion": "success"}
WAITING = {"status": "completed", "conclusion": "action_required"}


class PublishTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.seed = self.root / "seed"
        self.git("init", "-q", "--bare", "-b", "main", str(self.root / "origin.git"), cwd=self.root)
        self.git("init", "-q", "-b", "main", str(self.seed), cwd=self.root)
        self.git("remote", "add", "origin", str(self.root / "origin.git"))
        self.write("scripts/deploy.sh", "code")
        self.write("data/route-stats.json", "{}")
        self.index({"1": ("tram", 100), "2": ("bus", 100)}, ["gone", *(f"s{n}" for n in range(150))])
        self.write("data/linije/1.json", "{}")
        self.manifest("zet-old", "rail-old")
        self.base = self.commit("base")
        self.git("push", "-q", "origin", "main")
        work = self.root / "work"
        self.git("clone", "-q", "--depth=1", f"file://{self.root}/origin.git", str(work), cwd=self.root)
        previous = os.getcwd()
        os.chdir(work)
        self.addCleanup(os.chdir, previous)

        self.head = roll.branch(*FEEDS)
        self.git("switch", "-q", "-c", self.head)
        self.manifest(*FEEDS)
        self.write("data/linije/1.json", '{"new": 1}')
        self.write("public/stanice/hero-trg-m.png", "png")
        self.index({"1": ("tram", 95), "2": ("bus", 95)}, [f"s{n}" for n in range(150)])
        (self.seed / "data/stanice/gone.json").unlink()
        self.sha = self.push()

        self.prs = [self.pr()]
        self.runs = [[GREEN, WAITING]]
        self.live = [LIVE]
        self.calls = []
        self.issues = [{"title": "Something else", "author_association": "OWNER"}]
        self.during_ci = self.before_push = lambda: None
        self.out, self.summary = self.root / "output", self.root / "summary"
        for target, value in (("gh", self.gh), ("served", self.served), ("time.sleep", lambda _: None)):
            patcher = patch(f"publish_data.{target}", value)
            patcher.start()
            self.addCleanup(patcher.stop)
        env = patch.dict(os.environ, GITHUB_OUTPUT=str(self.out), GITHUB_STEP_SUMMARY=str(self.summary))
        env.start()
        self.addCleanup(env.stop)

    def git(self, *args, cwd=None):
        return subprocess.check_output(["git", *args], cwd=cwd or self.seed, text=True).strip()

    def write(self, path, text):
        (self.seed / path).parent.mkdir(parents=True, exist_ok=True)
        (self.seed / path).write_text(text)

    def index(self, lines, stops):
        self.write("data/linije/index.json", json.dumps(
            {"lines": [dict(broj=broj, mode=mode, dailyDepartures=count) for broj, (mode, count) in lines.items()]}))
        self.write("data/stanice/index.json", json.dumps({"stops": [dict(slug=slug) for slug in stops]}))
        for path in [f"data/linije/{broj}.json" for broj in lines] + [f"data/stanice/{slug}.json" for slug in stops]:
            if not (self.seed / path).exists():
                self.write(path, "{}")

    def manifest(self, zet, rail):
        self.write("data/gtfs/checksums.sha256", f"{zet}  zet.zip\nraw  hzpp.zip\narchive-{rail}  hzpp-zagreb.zip\n")
        self.write("data/gtfs/hzpp-content.sha256", f"archive-{rail}  {rail}\n")

    def commit(self, message, email="bot@doseg.hr", *extra):
        self.git("add", "-A")
        self.git("-c", "user.name=test", "-c", f"user.email={email}", "commit", "-q", "-m", message, *extra)
        return self.git("rev-parse", "HEAD")

    def push(self, email="bot@doseg.hr"):
        sha = self.commit("data", email)
        self.git("push", "-q", "-f", "origin", f"HEAD:{self.head}")
        return sha

    def amend(self):
        self.sha = self.commit("data", "bot@doseg.hr", "--amend")
        self.git("push", "-q", "-f", "origin", f"HEAD:{self.head}")
        self.prs = [self.pr()]

    def pr(self, **changes):
        return {"number": 7, "url": "pull/7", "state": "OPEN", "isDraft": False, "isCrossRepository": False,
                "author": {"login": "app/github-actions"}, "headRefName": self.head, "headRefOid": self.sha, **changes}

    def gh(self, *args):
        self.calls.append(args)
        if args[:2] == ("pr", "list"):
            return json.dumps(self.prs)
        if args[:2] == ("run", "list"):
            self.assertEqual(args[args.index("--workflow") + 1], "ci.yml")
            sha = args[args.index("--commit") + 1]
            runs = self.runs.pop(0) if len(self.runs) > 1 else self.runs[0]
            self.during_ci()
            if runs is None:
                raise subprocess.CalledProcessError(1, "gh")
            return json.dumps([{"headSha": sha, "url": "run", **run} for run in runs])
        if args[0] == "api" and "/issues?state=open" in args[1]:
            self.before_push()
            return json.dumps(self.issues)
        if args[0] == "api" and "compare" in args[1]:
            return self.compare
        raise AssertionError(args)

    def served(self):
        return self.live.pop(0) if len(self.live) > 1 else self.live[0]

    def merge(self, sync="success", regen="success", feeds=FEEDS):
        publish.merge(feeds, sync, regen, self.base)

    def main(self):
        return self.git("ls-remote", "origin", "refs/heads/main").split()[0]

    def main_moves(self):
        self.git("switch", "-q", "main")
        self.write("app.ts", "code")
        self.moved = self.commit("code", "person@example.com")
        self.git("push", "-q", "origin", "main")
        self.during_ci = self.before_push = lambda: None

    def hook(self, script):
        path = self.root / "origin.git/hooks/pre-receive"
        path.write_text("#!/bin/sh\n" + script)
        path.chmod(0o755)

    def refuses(self, reason, **kwargs):
        with self.assertRaisesRegex(SystemExit, "::error::.*" + reason):
            self.merge(**kwargs)
        self.assertNotEqual(self.main(), self.sha)
        self.assertNotIn("merged=", self.out.read_text() if self.out.exists() else "")

    def test_publishes_pinned_to_the_tested_head_and_records_the_previous_commit(self):
        self.runs = [None, [WAITING], [{"status": "in_progress", "conclusion": ""}, WAITING], [GREEN, WAITING]]
        self.merge()
        self.assertEqual(self.main(), self.sha)
        self.assertEqual(self.out.read_text(), f"previous={LIVE}\nmerged={self.sha}\n")
        self.assertIn(f"Previous published commit: {LIVE} (main was {self.base})", self.summary.read_text())

    def test_refuses_without_a_sync_and_gate_in_this_run(self):
        for outcome in ("failure", "skipped", "cancelled", "", None):
            self.refuses("routing sync", sync=outcome)
            self.refuses("regen-data-gate", regen=outcome)
        self.assertEqual(self.calls, [])

    def test_refuses_any_pr_but_the_bots_own_for_the_selected_feeds(self):
        superseded = self.pr(headRefName=roll.branch("zet-old", "rail-new"))
        for prs in ([], [superseded], [self.pr(isCrossRepository=True)], [self.pr(), self.pr(number=8)]):
            self.prs = prs
            self.refuses("expected one open same-repo PR")
        self.prs = [self.pr()]
        self.prs[0]["author"] = {"login": "mislavjc"}
        self.refuses("not the refresh bot")
        self.prs = [self.pr(isDraft=True)]
        self.refuses("draft")

    def test_a_newer_selection_never_merges_the_older_pr(self):
        self.refuses("expected one open same-repo PR", feeds=("zet-newest", "rail-new"))

    def test_refuses_unless_ci_succeeded_on_the_exact_head(self):
        for conclusion in ("failure", "cancelled", "skipped", "neutral", "timed_out"):
            self.runs = [[{"status": "completed", "conclusion": conclusion}, GREEN]]
            self.refuses("CI did not succeed")
        self.runs = [[{**GREEN, "headSha": "c" * 40}]]
        self.refuses("CI did not succeed")
        for unfinished in ([], [WAITING], [{"status": "queued", "conclusion": ""}, GREEN], None):
            self.runs = [unfinished]
            self.refuses("CI did not finish")

    def test_refuses_files_outside_the_generated_allowlist(self):
        for path in (".github/workflows/ci.yml", "scripts/deploy.sh", "data/adrese.json", "data/linije/a/b.json",
                     "data/linije/run.py", "public/linije/hero-1.svg", "public/logo.png", "lib/data/linije/1.json"):
            with self.subTest(path):
                self.write(path, "changed")
                self.amend()
                self.refuses("not generated timetable data")
                self.git("rm", "-q", "--cached", path)
                (self.seed / path).unlink()
                if path == "scripts/deploy.sh":
                    self.write(path, "code")
        self.amend()
        self.merge()

    def test_refuses_code_deletions_lost_totals_and_symlinks(self):
        for path in ("scripts/deploy.sh", "data/route-stats.json", "data/linije/index.json"):
            with self.subTest(path):
                text = (self.seed / path).read_text()
                (self.seed / path).unlink()
                self.amend()
                self.refuses("not generated timetable data")
                self.write(path, text)
        (self.seed / "data/linije/1.json").unlink()
        (self.seed / "data/linije/1.json").symlink_to("../../scripts/deploy.sh")
        self.amend()
        self.refuses("mode 120000")

    def test_refuses_extra_commits_and_other_authors(self):
        self.write("data/linije/1.json", '{"new": 2}')
        self.sha = self.push()
        self.prs = [self.pr()]
        self.refuses("not a single refresh commit")
        self.git("reset", "-q", "--soft", self.base)
        self.sha = self.push("someone@example.com")
        self.prs = [self.pr()]
        self.refuses("not a single refresh commit")

    def test_refuses_data_generated_from_other_feeds(self):
        self.manifest("zet-old", "rail-new")
        self.amend()
        self.refuses("not generated from the selected feeds")

    def test_holds_a_large_loss_for_a_person_and_names_it(self):
        self.index({"1": ("tram", 95), "2": ("bus", 0)}, [f"s{n}" for n in range(150)])
        self.amend()
        self.refuses("pull/7 is held for a person.*lines left without departures: 2 \\(100 to 0\\).*merge it by hand")
        held = self.out.read_text()
        self.assertTrue(held.startswith("held="))
        self.assertIn("2 (100 to 0)", held)
        self.assertEqual(held.count("\n"), 1)

    def test_holds_when_pages_vanish_but_the_index_still_lists_them(self):
        (self.seed / "data/linije/1.json").unlink()
        self.amend()
        self.refuses("tram lines gone: 1")

    def test_refuses_when_the_pr_or_main_moves_while_ci_runs(self):
        def pushed():
            self.prs = [self.pr(headRefOid="c" * 40)]
        self.during_ci = pushed
        self.refuses("changed while CI ran")
        self.prs = [self.pr()]
        self.during_ci = self.main_moves
        self.refuses("main moved")

    def test_main_moving_after_the_last_check_is_rejected_by_the_push_itself(self):
        self.before_push = self.main_moves
        self.refuses("did not confirm the merge")
        self.assertEqual(self.main(), self.moved)

    def test_a_stop_issue_opened_during_the_run_stops_it(self):
        def opened():
            self.issues = [{"title": "stop data publishing ", "author_association": "OWNER"}]
        self.during_ci = opened
        self.refuses("stops publishing")
        self.during_ci = lambda: None
        self.issues[0]["author_association"] = "NONE"
        self.merge()

    def test_an_older_refresh_cannot_merge_over_a_newer_one(self):
        self.merge()
        self.git("switch", "-q", "-c", "older", self.base)
        self.manifest("zet-older", "rail-new")
        self.commit("older data")
        self.git("fetch", "-q", "origin", "main")
        merged = subprocess.run(["git", "-c", "user.name=t", "-c", "user.email=t@t", "merge", "FETCH_HEAD"],
                                cwd=self.seed, capture_output=True, text=True)
        self.assertIn("CONFLICT (content): Merge conflict in data/gtfs/checksums.sha256", merged.stdout)

    def test_refuses_without_a_healthy_site_to_record(self):
        self.live = [None]
        self.refuses("no previous commit")

    def test_unconfirmed_merge_fails_without_reporting_a_merge(self):
        self.hook("exit 1")
        self.refuses("did not confirm the merge")

    def test_a_merge_whose_answer_was_lost_still_counts(self):
        real = publish.git

        def lost(*args):
            result = real(*args)
            if args[0] == "push":
                raise subprocess.CalledProcessError(1, "git")
            return result
        with patch("publish_data.git", lost):
            self.merge()
        self.assertIn(f"merged={self.sha}", self.out.read_text())

    def test_verify_waits_for_the_merged_commit(self):
        self.live = [LIVE, None, MERGED]
        publish.verify(MERGED, LIVE)
        self.assertEqual(self.calls, [])
        self.assertIn(MERGED, self.summary.read_text())

    def test_verify_accepts_only_a_newer_commit_that_contains_the_data(self):
        self.live = ["c" * 40]
        self.compare = "ahead"
        publish.verify(MERGED, LIVE)
        for self.compare in ("diverged", "behind"):
            with self.assertRaisesRegex(SystemExit, "::error::.*site reports c"):
                publish.verify(MERGED, LIVE)

    def test_verify_alerts_when_the_site_stays_old_or_unhealthy(self):
        for live, reason in ((LIVE, "site reports a"), (None, "no healthy commit")):
            self.live = [live]
            with self.assertRaisesRegex(SystemExit, "::error::.*" + reason):
                publish.verify(MERGED, LIVE)


class LossTests(unittest.TestCase):
    lines = {**{f"t{n}": ("tram", 100) for n in range(10)}, **{f"b{n}": ("bus", 100) for n in range(20)},
             "quiet": ("bus", 19), "seasonal": ("bus", 0)}
    stops = {f"s{n}" for n in range(200)}

    def losses(self, changes=None, gone=(), stops=None):
        lines = {line: value for line, value in {**self.lines, **(changes or {})}.items() if line not in gone}
        return publish.losses((self.lines, self.stops), (lines, self.stops if stops is None else stops))

    def test_growth_and_small_losses_pass(self):
        self.assertEqual(self.losses(), [])
        self.assertEqual(self.losses({"new": ("tram", 5), "seasonal": ("bus", 30)}, stops=self.stops | {"new"}), [])

    def test_any_tram_line_gone(self):
        self.assertEqual(self.losses(gone=["t3"]), ["tram lines gone: t3"])
        self.assertEqual(self.losses({"t3": ("bus", 100)}), ["tram lines gone: t3"])

    def test_more_than_two_lines_gone(self):
        self.assertEqual(self.losses(gone=["b1", "quiet"]), [])
        self.assertEqual(self.losses(gone=["b1", "quiet", "seasonal"]), ["3 lines gone: b1, quiet, seasonal"])

    def test_net_stop_loss_over_one_percent(self):
        self.assertEqual(self.losses(stops=self.stops - {"s1", "s2"}), [])
        self.assertEqual(self.losses(stops=self.stops - {"s1", "s2", "s3"} | {"new"}), [])
        self.assertEqual(self.losses(stops=self.stops - {"s1", "s2", "s3"}),
                         ["stops fell from 200 to 197, gone: s1, s2, s3"])

    def test_departures_of_a_mode_down_more_than_ten_percent(self):
        self.assertEqual(self.losses({"t1": ("tram", 60), "t2": ("tram", 60), "t3": ("tram", 80)}), [])
        self.assertEqual(self.losses({"t1": ("tram", 60), "t2": ("tram", 60), "t3": ("tram", 79)}),
                         ["tram departures fell from 1000 to 899: t1 (100 to 60), t2 (100 to 60), t3 (100 to 79)"])
        self.assertRegex(self.losses({f"b{n}": ("bus", 80) for n in range(11)})[0],
                         "^bus departures fell from 2019 to 1799: b0 ")

    def test_a_line_losing_half_its_departures(self):
        self.assertEqual(self.losses({"b1": ("bus", 51), "quiet": ("bus", 1)}), [])
        self.assertEqual(self.losses({"b1": ("bus", 50)}),
                         ["lines that lost at least half their departures: b1 (100 to 50)"])

    def test_a_line_dropping_to_zero(self):
        self.assertEqual(self.losses({"quiet": ("bus", 0)}), ["lines left without departures: quiet (19 to 0)"])

    def test_the_december_24_refresh_is_held(self):
        real = json.loads(Path(__file__).with_name("fixtures").joinpath("refresh-90.json").read_text())
        old, new = ({line: (mode, counts[side]) for line, (mode, *counts) in real["lines"].items()} for side in (0, 1))
        kept = {f"kept-{n}" for n in range(real["stopsKept"])}
        self.assertEqual(publish.losses((old, kept | set(real["stopsGone"])), (new, kept | set(real["stopsNew"]))),
                         ["lines that lost at least half their departures: 216 (31 to 11)"])


class ProbeTests(unittest.TestCase):
    @patch("publish_data.subprocess.run")
    def test_served_needs_a_healthy_full_commit(self, run):
        for body, expected in ((dict(status="ok", commit=LIVE), LIVE), (dict(status="degraded", commit=LIVE), None),
                               (dict(status="ok", commit="unknown"), None), (dict(status="ok"), None), ([], None)):
            run.return_value.stdout = json.dumps(body)
            self.assertEqual(publish.served(), expected)
        run.return_value.stdout = ""
        self.assertIsNone(publish.served())


class WiringTests(unittest.TestCase):
    root = Path(__file__).parents[1]

    def step(self, name):
        workflow = (self.root / ".github/workflows/update-data.yml").read_text()
        return workflow.split(f"- name: {name}\n")[1].split("\n      - ")[0]

    def test_merge_step_uses_this_runs_outcomes_and_the_off_switch(self):
        self.assertIn("id: sync\n", self.step("Sync live routing every day regardless of page generation"))
        self.assertIn("id: regen\n", self.step("Regenerate page data on server"))
        step = self.step("Merge the data PR this run generated")
        self.assertIn("(vars.DATA_AUTO_PUBLISH == '' || vars.DATA_AUTO_PUBLISH == 'on') &&", step)
        self.assertIn("SYNC: ${{ steps.sync.outcome }}", step)
        self.assertIn("REGEN: ${{ steps.regen.outcome }}", step)

    @patch("gtfs_roll.gh")
    def test_a_review_left_by_an_earlier_run_reaches_the_refusal(self, gh):
        head = roll.branch(*FEEDS)
        gh.side_effect = [json.dumps([dict(headRefName=head, headRefOid="abc", url="review", mergeable="MERGEABLE",
                                           isCrossRepository=False)]), json.dumps([GREEN])]
        with tempfile.NamedTemporaryFile() as output, patch.dict(os.environ, GITHUB_OUTPUT=output.name):
            roll.plan(FEEDS)
            self.assertIn("regenerate=false\npending=true\n", output.read().decode())
        self.assertIn("steps.diff.outputs.pending == 'true' ||", self.step("Merge the data PR this run generated"))

    def test_a_merge_starts_deploy_and_ci_and_failures_alert(self):
        deploy = self.step("Deploy the merged data and verify the public site")
        self.assertLess(deploy.index("gh workflow run deploy.yml --ref main"), deploy.index("publish_data.py verify"))
        self.assertIn("gh workflow run ci.yml --ref main", self.step("Run CI on main after the data merge"))
        alert = self.step("Open or refresh failed roll issue")
        self.assertIn("if: failure()", alert)
        self.assertIn("HELD: ${{ steps.merge.outputs.held }}", alert)
        self.assertIn("Compared with main, $HELD.", alert)

    def test_the_server_pushes_only_after_the_gate(self):
        script = (self.root / "scripts/regen-data.sh").read_text()
        order = [script.index(line) for line in ("\nset -euo pipefail\n", "\npython3 scripts/regen-data-gate.py\n",
                                                 "\n  git push ")]
        self.assertEqual(order, sorted(order))
