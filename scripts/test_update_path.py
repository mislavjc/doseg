"""Run the real refresh, regeneration and deploy scripts against a fake server:
real Git, files and locks, with docker and curl replaced by small stand-ins."""

from datetime import datetime, timedelta
import fcntl
import hashlib
import json
import os
from pathlib import Path
import runpy
import shutil
import signal
import subprocess
import tempfile
import textwrap
import time
import unittest
from zipfile import ZipFile
from zoneinfo import ZoneInfo

SCRIPTS = Path(__file__).parent
DEPLOY = SCRIPTS.parent / ".github/workflows/deploy.yml"
TODAY = datetime.now(ZoneInfo("Europe/Zagreb")).date()
content = runpy.run_path(str(SCRIPTS / "gtfs-content.py"))["digest"]


def feed(path, kind, version=None, days=60):
    with ZipFile(path, "w") as z:
        z.writestr("routes.txt", f"route_id,route_type\n8,{kind}\n")
        z.writestr("trips.txt", "route_id,service_id\n8,daily\n")
        z.writestr("calendar.txt", "service_id,start_date,end_date,monday,tuesday,wednesday,thursday,friday,"
                   f"saturday,sunday\ndaily,{TODAY - timedelta(days=9):%Y%m%d},{TODAY + timedelta(days=days):%Y%m%d},"
                   "1,1,1,1,1,1,1\n")
        if version:
            z.writestr("feed_info.txt", f'feed_publisher_name,feed_version\nZET,"{version}"\n')


def zet(path, version, days=60):
    feed(path, 0, version, days)
    return hashlib.sha256(path.read_bytes()).hexdigest()


def rail(path, days=60):
    feed(path, 2, days=days)
    return content(path)


class Server(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.live, self.bin = self.root / "doseg", self.root / "bin"
        self.bin.mkdir()
        self.git("init", "-q", "--bare", "-b", "main", str(self.root / "origin.git"), cwd=self.root)
        self.git("clone", "-q", str(self.root / "origin.git"), str(self.live), cwd=self.root)
        self.git("switch", "-q", "-c", "main")
        self.git("config", "user.name", "test")
        self.git("config", "user.email", "test@example.com")
        (self.live / "scripts").mkdir()
        for path in SCRIPTS.glob("*"):
            if path.suffix in (".py", ".sh"):
                shutil.copy(path, self.live / "scripts")
        shutil.copy(SCRIPTS.parent / ".gitignore", self.live)
        self.write("Caddyfile", "")
        self.write("data/linije/1.json", "main")
        self.write("data/stanice/trg.json", "main")
        self.write("data/district-scores.json", "main")
        self.write("data/osm/.gitkeep", "")
        self.write("data/gtfs/.gitkeep", "")
        self.zet, self.rail = (self.live / "data/gtfs" / name for name in ("zet.zip", "hzpp-zagreb.zip"))
        self.zet_sha, self.rail_sha = zet(self.zet, "000400"), rail(self.rail)
        self.manifest(self.zet_sha, self.rail_sha)
        self.base = self.commit("base")
        for name in ("walk-graph.bin", "osm/croatia.osm.pbf", "osm/zagreb.osm.pbf"):
            self.write(f"data/{name}", "graph")
        self.old = self.disk()
        self.health(TODAY)
        self.env = {**os.environ, "PATH": f"{self.bin}:{os.environ['PATH']}", "ROOT": str(self.root),
                    "LIVE": str(self.live), "REGEN_LOCK": str(self.root / "doseg.lock"), "GITHUB_SHA": self.base,
                    "ALLOW_WEEKEND_REGEN": "1", "REGEN_BRANCH": "gtfs-refresh-test"}
        for name in ("DEFER_UNTIL", "ZET_UNREACHABLE", "GH_TOKEN", "GITHUB_REPOSITORY"):
            self.env.pop(name, None)

    def git(self, *args, cwd=None):
        return subprocess.check_output(["git", *args], cwd=cwd or self.live, text=True).strip()

    def write(self, path, text):
        (self.live / path).parent.mkdir(parents=True, exist_ok=True)
        (self.live / path).write_text(text)

    def manifest(self, zet_sha, rail_sha, root=None):
        gtfs = (root or self.live) / "data/gtfs"
        (gtfs / "checksums.sha256").write_text(f"{zet_sha}  zet.zip\nraw  hzpp.zip\nzip-{rail_sha}  hzpp-zagreb.zip\n")
        (gtfs / "hzpp-content.sha256").write_text(f"zip-{rail_sha}  {rail_sha}\n")

    def disk(self):
        return hashlib.sha256(self.zet.read_bytes() + self.rail.read_bytes()).hexdigest()

    def serving(self):
        return self.log("serving")[0].split()[0]

    def sync(self, zet_sha=None, rail_sha=None, **env):
        return self.run_script("scripts/refresh-gtfs.sh", "--sync", ZET_SHA=zet_sha or self.zet_sha,
                               RAIL_SHA=rail_sha or self.rail_sha, **env)

    def commit(self, message):
        self.git("add", "-A")
        self.git("commit", "-q", "--allow-empty", "-m", message)
        self.git("push", "-q", "origin", "HEAD:main")
        return self.git("rev-parse", "HEAD")

    def health(self, day):
        (self.root / "health").write_text(json.dumps(
            dict(status="ok", feed=dict(serviceDate=str(day), fallback=False))))

    def tool(self, name, script):
        (self.bin / name).write_text("#!/bin/bash\n" + textwrap.dedent(script))
        (self.bin / name).chmod(0o755)

    def run_script(self, *args, **env):
        return subprocess.run(["bash", *args], cwd=self.live, env={**self.env, **env}, capture_output=True, text=True)

    def log(self, name="log"):
        path = self.root / name
        return path.read_text().splitlines() if path.exists() else []


SERVER = """
    case "$*" in
      *"exec -T isochrone"*) cat "$ROOT/health"; exit;;
      *"--no-deps --force-recreate"*) echo day >> "$ROOT/log"; sed -i "s/[0-9-]\\{10\\}/$(TZ=Europe/Zagreb date +%F)/" "$ROOT/health"; exit;;
      *"rm -sf isochrone otp"*) rm -f "$ROOT/two-containers"; exit;;
      *"force-recreate --wait"*) echo rebuild >> "$ROOT/log"
        if [ -f "$ROOT/two-containers" ]; then exit 1; fi
        if [ -f "$ROOT/hang" ]; then rm "$ROOT/hang"; touch "$ROOT/hanging" "$ROOT/two-containers"; exec sleep 60; fi
        cat data/gtfs/zet.zip data/gtfs/hzpp-zagreb.zip | sha256sum > "$ROOT/serving"
        ! grep -qs "$(cut -d' ' -f1 "$ROOT/serving")" "$ROOT/broken"; exit;;
    esac"""
CURL = """
    out=/dev/null
    while [ $# -gt 0 ]; do [ "$1" = -o ] && out="$2"; url="$1"; shift; done
    case "$url" in *hzpp*) from=hzpp;; *) from=zet;; esac
    [ -f "$ROOT/$from" ] || exit 28
    cp "$ROOT/$from" "$out"; echo "x-fetched-at: $(date +%s)" """


class RefreshTests(Server):
    """scripts/refresh-gtfs.sh. OTP serves whatever feeds were on disk when it last started."""

    def setUp(self):
        super().setUp()
        self.tool("docker", SERVER)
        self.tool("curl", CURL)
        self.write("scripts/filter-hzpp-gtfs.py", "import shutil, sys; shutil.copy(sys.argv[1], sys.argv[2])")
        self.env["GITHUB_SHA"] = self.commit("scripts")

    def publish(self, zet_sha, rail_sha):
        self.manifest(zet_sha, rail_sha)
        self.env["GITHUB_SHA"] = self.commit("data")

    def activate(self, revision="HEAD"):
        return self.run_script("scripts/refresh-gtfs.sh", "--activate", revision)

    def test_routing_keeps_its_feeds_until_their_pages_are_deployed(self):
        new, new_rail = zet(self.root / "zet", "000401"), rail(self.root / "hzpp", 50)
        run = self.sync(new, new_rail)
        self.assertEqual(run.returncode, 0, run.stderr)
        self.assertEqual((self.log(), self.disk()), ([], self.old))
        self.assertEqual(self.activate().returncode, 0)
        self.assertEqual(self.log(), [])

        previous = self.env["GITHUB_SHA"]
        self.publish(new, new_rail)
        self.assertEqual(self.activate().returncode, 0)
        self.assertEqual((self.log(), self.serving()), (["rebuild"], self.disk()))
        self.assertEqual((content(self.rail), hashlib.sha256(self.zet.read_bytes()).hexdigest()), (new_rail, new))
        self.assertEqual(self.activate(previous).returncode, 0)
        self.assertEqual((self.serving(), self.disk()), (self.old, self.old))
        self.assertEqual([path.name for path in self.zet.parent.iterdir() if path.suffix in (".new", ".bak")], [])

    def test_a_held_refresh_never_lets_routing_run_past_its_last_day(self):
        for days, moves in ((60, False), (2, False), (1, True), (0, True), (-1, True)):
            for down in (False, True):
                with self.subTest(days=days, down=down):
                    self.zet_sha = zet(self.zet, "000400", days)
                    self.old = self.disk()
                    shutil.rmtree(self.live / "data/gtfs/feeds", ignore_errors=True)
                    (self.live / "data/gtfs/next").unlink(missing_ok=True)
                    (self.root / "log").write_text("")
                    self.publish(self.zet_sha, self.rail_sha)
                    new = zet(self.root / "zet", "000401")
                    if down:
                        (self.live / "data/gtfs/feeds").mkdir()
                        shutil.copy(self.root / "zet", self.live / f"data/gtfs/feeds/zet-{new}.zip")
                        self.write("data/gtfs/next", f"{new} {self.rail_sha}\n")
                        run = self.sync(ZET_UNREACHABLE="true")
                    else:
                        run = self.sync(new)
                    self.assertEqual(run.returncode, 0, run.stderr)
                    self.assertEqual(self.log(), ["rebuild"] if moves else [])
                    self.assertEqual(self.disk() != self.old, moves)
                    # A code deploy meanwhile must not take routing back to the feed that runs out.
                    self.assertEqual(self.activate().returncode, 0)
                    self.assertEqual(self.disk() != self.old, moves)

    def test_a_feed_accepted_but_not_yet_live_still_counts_as_the_newest(self):
        self.assertEqual(self.sync(zet(self.root / "zet", "000402")).returncode, 0)
        self.assertNotEqual(self.sync(zet(self.root / "zet", "000401")).returncode, 0)
        self.assertNotEqual(self.sync().returncode, 0)

    def test_an_unhealthy_new_feed_is_undone(self):
        new = zet(self.root / "zet", "000401")
        self.sync(new)
        self.publish(new, self.rail_sha)
        (self.root / "broken").write_text(
            hashlib.sha256((self.root / "zet").read_bytes() + self.rail.read_bytes()).hexdigest())
        self.assertNotEqual(self.activate().returncode, 0)
        self.assertEqual((self.serving(), self.disk()), (self.old, self.old))
        self.assertFalse((self.live / "data/gtfs/applying").exists())

    def test_an_older_or_unnumbered_feed_never_replaces_a_newer_one(self):
        self.health(TODAY - timedelta(days=1))
        for version in ("000399", None):
            older = zet(self.root / "zet", version)
            self.assertNotEqual(self.sync(older).returncode, 0)
            self.assertNotEqual(self.run_script("scripts/refresh-gtfs.sh", "--download").returncode, 0)
            self.assertEqual(self.disk(), self.old)
        self.assertEqual(self.log(), ["day"])
        self.assertEqual(self.sync(zet(self.root / "zet", "000399"), ALLOW_OLDER_FEED="1").returncode, 0)

    def test_failed_downloads_keep_both_feeds_and_still_roll_the_day(self):
        new = zet(self.root / "zet", "000401")
        for case in (dict(rail_sha="new"), dict(zet_sha=new, rail_sha="new"), dict(zet_sha="0" * 64)):
            self.health(TODAY - timedelta(days=1))
            (self.root / "log").write_text("")
            self.assertNotEqual(self.sync(**case).returncode, 0)
            self.assertEqual((self.log(), self.disk()), (["day"], self.old))
            self.assertEqual(list(self.zet.parent.glob("*.new")), [])

    def test_a_rebuild_cut_off_midway_never_leaves_feeds_that_otp_does_not_serve(self):
        new = zet(self.root / "zet", "000401")
        self.sync(new)
        self.publish(new, self.rail_sha)
        for kill in (signal.SIGTERM, signal.SIGKILL):
            with self.subTest(kill):
                (self.root / "hang").touch()
                run = subprocess.Popen(["bash", "scripts/refresh-gtfs.sh", "--activate", "HEAD"], cwd=self.live,
                                       env=self.env,
                                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
                while not (self.root / "hanging").exists():
                    self.assertIsNone(run.poll(), "the refresh ended without rebuilding OTP")
                    time.sleep(0.05)
                (self.root / "hanging").unlink()
                self.assertNotEqual(self.disk(), self.old)
                if kill == signal.SIGKILL:
                    os.killpg(run.pid, kill)
                else:
                    os.kill(run.pid, kill)
                    subprocess.run(["pkill", "-s", str(run.pid), "sleep"], check=True)
                run.wait()
                self.assertEqual(self.sync(ZET_UNREACHABLE="true").returncode, 0)
                self.assertEqual(self.serving(), self.disk())
                self.assertEqual(self.disk(), self.old)

    def test_a_manual_refresh_waits_for_page_generation(self):
        zet(self.root / "zet", "000401")
        with open(self.root / "doseg.lock", "w") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            with self.assertRaises(subprocess.TimeoutExpired):
                subprocess.run(["bash", "scripts/refresh-gtfs.sh", "--download"], cwd=self.live, env=self.env,
                               stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=2)
        self.assertEqual(self.disk(), self.old)
        self.assertEqual(self.log(), [])


class RegenTests(Server):
    """scripts/regen-data.sh. The stand-in scorer changes, adds and removes pages like the real one."""

    def setUp(self):
        super().setUp()
        self.tool("docker", """
            snapshot() { (cd "$LIVE" && git status --porcelain --untracked-files=all | sha256sum) >> "$ROOT/live"; }
            case "$*" in
              *--ordinary-weekday) echo 2026-12-14;;
              "exec doseg-regen-reach"*) echo '{"serviceDate":"2026-12-14"}';;
              *"exec -T isochrone"*) cat "$ROOT/health";;
              *"--name doseg-regen-otp otp") sha256sum < data/gtfs/zet.zip > "$ROOT/staged"; ls data/osm > "$ROOT/osm";;
              inspect*doseg-regen-otp) echo healthy;;
              *--line-pages) echo "$*" > "$ROOT/scorer"; echo new > data/linije/1.json; echo new > data/linije/999.json
                             echo new > data/district-scores.json; snapshot
                             [ ! -f "$ROOT/swap" ] || { cp "$ROOT/swap" "$LIVE/data/gtfs/zet.zip.new"
                               mv "$LIVE/data/gtfs/zet.zip.new" "$LIVE/data/gtfs/zet.zip"; };;
              "run --rm"*) mkdir -p public/linije; echo png > public/linije/hero-999.png; snapshot;;
            esac""")
        self.new = zet(self.root / "zet", "000401")
        (self.live / "data/gtfs/feeds").mkdir()
        shutil.copy(self.root / "zet", self.live / f"data/gtfs/feeds/zet-{self.new}.zip")
        shutil.copy(self.rail, self.live / f"data/gtfs/feeds/rail-{self.rail_sha}.zip")
        self.clean = self.live_state()

    def live_state(self):
        files = subprocess.check_output(["git", "status", "--porcelain", "--untracked-files=all"], cwd=self.live)
        return hashlib.sha256(files).hexdigest(), self.git("rev-parse", "HEAD")

    def regen(self, **env):
        checksums = f"{self.new}  zet.zip\nraw  hzpp.zip\narchive  hzpp-zagreb.zip"
        return self.run_script("scripts/regen-data.sh", ZET_SHA=self.new, RAIL_SHA=self.rail_sha,
                               CHECKSUMS=checksums, **env)

    def pass_gate(self):
        self.write("scripts/regen-data-gate.py", "")
        self.env["GITHUB_SHA"] = self.commit("gate")
        self.clean = self.live_state()

    def refresh_branch(self):
        return self.git("ls-remote", "origin", "refs/heads/gtfs-refresh-test")

    def test_the_live_folder_never_sees_generated_files(self):
        self.pass_gate()
        run = self.regen()
        self.assertEqual(run.returncode, 0, run.stderr)
        self.assertEqual((self.log("staged")[0].split()[0], self.disk()), (self.new, self.old))
        self.assertEqual(self.log("osm"), ["croatia.osm.pbf", "zagreb.osm.pbf"])
        self.assertIn("OTP_URL=http://doseg-regen-otp:8080", self.log("scorer")[0])
        self.assertEqual({line.split()[0] for line in self.log("live")}, {self.clean[0]})
        self.assertEqual(self.live_state(), self.clean)
        self.assertFalse((self.root / "doseg-regen").exists())
        sha = self.refresh_branch().split()[0]
        self.git("fetch", "-q", "origin", sha)
        self.assertEqual(self.git("rev-parse", f"{sha}^"), self.env["GITHUB_SHA"])
        self.assertEqual(self.git("diff", "--name-only", f"{sha}^", sha).splitlines(),
                         ["data/district-scores.json", "data/gtfs/checksums.sha256", "data/gtfs/hzpp-content.sha256",
                          "data/linije/1.json", "data/linije/999.json", "public/linije/hero-999.png"])

    def test_a_failed_gate_pushes_nothing_and_leaves_nothing_behind(self):
        run = self.regen()
        self.assertIn("GATE FAIL", run.stderr)
        self.assertNotEqual(run.returncode, 0)
        self.assertEqual(self.refresh_branch(), "")
        self.assertEqual(self.live_state(), self.clean)
        self.assertFalse((self.root / "doseg-regen").exists())

    def test_the_gate_reads_the_feed_the_run_started_with(self):
        self.write("scripts/regen-data-gate.py", "import hashlib, os\nopen(os.environ['ROOT'] + '/gated', 'w').write("
                   "hashlib.sha256(open('data/gtfs/zet.zip', 'rb').read()).hexdigest())\n")
        self.env["GITHUB_SHA"] = self.commit("gate")
        zet(self.root / "swap", "000401")
        self.assertEqual(self.regen().returncode, 0)
        self.assertEqual(self.log("gated"), [self.new])

    def test_refuses_an_interrupted_refresh_and_another_revision(self):
        self.pass_gate()
        (self.live / "data/gtfs/applying").touch()
        self.assertIn("interrupted", self.regen().stderr)
        (self.live / "data/gtfs/applying").unlink()
        self.assertNotEqual(self.regen(GITHUB_SHA=self.base).returncode, 0)
        self.assertEqual(self.refresh_branch(), "")

    def test_a_leftover_checkout_from_a_killed_run_is_replaced(self):
        self.pass_gate()
        self.git("worktree", "add", "-q", "--detach", str(self.root / "doseg-regen"))
        (self.root / "doseg-regen/data/linije/888.json").write_text("rejected")
        self.assertEqual(self.regen().returncode, 0)
        self.assertNotIn("888", self.git("ls-tree", "-r", "--name-only", self.refresh_branch().split()[0]))


class DeployTests(Server):
    """The script inside deploy.yml. The app reports the commit it was last built from, unless that commit is bad."""

    def setUp(self):
        super().setUp()
        text = DEPLOY.read_text()
        script = textwrap.dedent(text.split("script: |\n")[1]).replace("/opt/doseg", str(self.live))
        (self.root / "deploy").write_text(script)
        self.tool("sleep", "")
        self.tool("curl", CURL)
        self.tool("docker", SERVER + """
            case "$*" in
              *build*) ls data/linije > "$ROOT/built"; [ ! -f "$ROOT/nobuild" ] || exit 1;;&
              *"up -d --build"*) echo "$GIT_SHA" | tee "$ROOT/served" >> "$ROOT/replaced"
                # Compose waits for the app because Caddy depends on it healthy.
                if grep -q "$GIT_SHA" "$ROOT/bad"; then exit 1; fi;;
              *"caddy reload"*) cat >> "$ROOT/caddy"; [[ "$*" != *--force* ]] || echo forced >> "$ROOT/caddy";;
              inspect*) grep -qs "$GIT_SHA" "$ROOT/dead" && echo unhealthy || echo healthy;;
              *"exec -T app"*) served=$(cat "$ROOT/served")
                grep -q "$served" "$ROOT/bad" && status=degraded || status=ok
                printf '{"status":"%s","commit":"%s"}' "$status" "$served";;
            esac""")
        (self.root / "bad").write_text("none")
        self.assertEqual(self.deploy().returncode, 0)

    def deploy(self):
        return self.run_script(str(self.root / "deploy"))

    def push(self, text, bad=False, feeds=None, path="app.ts"):
        clone = self.root / "clone"
        if not clone.exists():
            self.git("clone", "-q", str(self.root / "origin.git"), str(clone), cwd=self.root)
        (clone / path).write_text(text)
        if feeds:
            self.manifest(*feeds, root=clone)
        self.git("add", "-A", cwd=clone)
        self.git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", text, cwd=clone)
        self.git("push", "-q", "origin", "main", cwd=clone)
        sha = self.git("rev-parse", "HEAD", cwd=clone)
        if bad:
            with open(self.root / "bad", "a") as out:
                out.write(f"\n{sha}")
        return sha

    def served(self):
        return self.log("served")[0]

    def test_a_failed_deploy_returns_to_the_commit_that_was_served(self):
        self.assertEqual(self.served(), self.base)
        self.push("cancelled")
        self.git("fetch", "-q", "origin")
        self.git("reset", "-q", "--hard", "origin/main")
        (self.root / "served").write_text(self.git("rev-parse", "HEAD"))
        self.push("broken", bad=True)
        self.assertNotEqual(self.deploy().returncode, 0)
        self.assertEqual((self.served(), self.git("rev-parse", "HEAD")), (self.base, self.base))

    def test_a_build_that_never_answers_does_not_replace_the_old_app(self):
        (self.root / "dead").write_text(self.push("out of memory", feeds=(self.next_feed(), self.rail_sha)))
        self.assertNotEqual(self.deploy().returncode, 0)
        self.assertEqual(set(self.log("replaced")), {self.base})
        self.assertEqual((self.served(), self.serving()), (self.base, self.old))
        self.assertEqual(self.log(), ["rebuild"] * 2)
        self.assertEqual(self.git("rev-parse", "HEAD"), self.base)

    def next_feed(self):
        new = zet(self.root / "zet", "000401")
        self.assertEqual(self.sync(new).returncode, 0)
        return new

    def test_routing_moves_with_the_pages_and_back_with_them(self):
        new = zet(self.root / "zet", "000401")
        self.assertEqual(self.sync(new).returncode, 0)
        self.assertEqual(self.disk(), self.old)
        bad = self.push("bad data", bad=True, feeds=(new, self.rail_sha))
        self.assertNotEqual(self.deploy().returncode, 0)
        self.assertEqual((self.served(), self.disk(), self.serving()), (self.base, self.old, self.old))
        self.assertEqual(self.log(), ["rebuild"] * 2)

        good = self.push("good data")
        self.assertEqual(self.deploy().returncode, 0)
        self.assertNotEqual(good, bad)
        self.assertEqual((self.served(), self.serving()), (good, self.disk()))
        self.assertNotEqual(self.disk(), self.old)

    def test_a_feed_otp_cannot_serve_stops_the_deploy_with_the_old_pair_live(self):
        new = zet(self.root / "zet", "000401")
        self.sync(new)
        (self.root / "broken").write_text(
            hashlib.sha256((self.root / "zet").read_bytes() + self.rail.read_bytes()).hexdigest())
        self.push("data", feeds=(new, self.rail_sha))
        self.assertNotEqual(self.deploy().returncode, 0)
        self.assertEqual((self.served(), self.serving()), (self.base, self.old))

    def test_a_failed_build_changes_nothing_that_is_live(self):
        self.push("data", feeds=(zet(self.root / "zet", "000401"), self.rail_sha))
        (self.root / "nobuild").touch()
        self.assertNotEqual(self.deploy().returncode, 0)
        self.assertEqual((self.log(), self.git("rev-parse", "HEAD")), ([], self.base))

    def test_a_failed_build_returns_the_checkout_to_the_served_commit(self):
        self.push("does not build")
        (self.root / "nobuild").touch()
        self.assertNotEqual(self.deploy().returncode, 0)
        self.assertEqual((self.served(), self.git("rev-parse", "HEAD")), (self.base, self.base))

    def test_caddy_gets_every_new_config_and_the_old_one_back_on_rollback(self):
        self.push("good\n", path="Caddyfile")
        self.assertEqual(self.deploy().returncode, 0)
        self.push("broken\n", bad=True, path="Caddyfile")
        self.assertNotEqual(self.deploy().returncode, 0)
        # Never forced: Caddy itself skips a config it already runs.
        self.assertEqual(self.log("caddy"), ["good", "broken", "good"])

    def test_generated_files_that_main_lacks_are_not_built_in(self):
        self.write("data/linije/999.json", "rejected")
        sha = self.push("fine")
        self.assertEqual(self.deploy().returncode, 0)
        self.assertEqual(self.served(), sha)
        self.assertEqual(self.log("built"), ["1.json"])
        self.assertTrue(self.zet.exists())

    def test_the_connection_outlives_the_wait_for_page_generation(self):
        minutes = int(DEPLOY.read_text().split("command_timeout: ")[1].split("m")[0])
        wait = int(DEPLOY.read_text().split("flock -w ")[1].split()[0]) / 60
        regen = SCRIPTS.parent / ".github/workflows/update-data.yml"
        longest = max(int(part.split("m")[0]) for part in regen.read_text().split("command_timeout: ")[1:])
        self.assertGreater(wait, longest)
        # Two OTP rebuilds of up to 10 minutes each when a deploy is rolled back, and two builds.
        self.assertGreaterEqual(minutes, wait + 40)


class RunwayTests(unittest.TestCase):
    def test_the_watchdog_alerts_two_weeks_before_service_ends(self):
        with tempfile.TemporaryDirectory() as tmp:
            for days in range(40):
                feed = Path(tmp) / "zet.zip"
                zet(feed, "000400", days)
                run = subprocess.run(["python3", str(SCRIPTS / "zet_service.py"), str(feed), "--watch"],
                                     capture_output=True, text=True)
                self.assertEqual(run.returncode != 0, days < 14, days)


class WorkflowTests(unittest.TestCase):
    def test_no_failure_before_the_sync_skips_it_and_none_ends_quietly(self):
        steps = (SCRIPTS.parent / ".github/workflows/update-data.yml").read_text().split("      - name: ")[1:]
        sync = next(n for n, step in enumerate(steps) if "refresh-gtfs.sh --sync" in step)
        for step in steps[:sync]:
            if not step.startswith("Stage future ZET"):
                self.assertIn("continue-on-error: true", step)
        self.assertNotIn("        if:", steps[sync])
        self.assertIn("steps.select.outcome != 'success'", steps[sync])
        self.assertIn("if: steps.select.outcome != 'success'", steps[sync + 1])
        self.assertIn("exit 1", steps[sync + 1])
        self.assertIn("if: failure() || cancelled()", steps[-1])


if __name__ == "__main__":
    unittest.main()
