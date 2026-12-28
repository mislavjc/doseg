import io
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import unittest
from zipfile import ZipFile

SCRIPT = Path(__file__).with_name("fetch_zet.py")
ROOT = SCRIPT.parents[1]


def archive(text):
    body = io.BytesIO()
    with ZipFile(body, "w") as z:
        z.writestr("trips.txt", text * 200)
    return body.getvalue()


ZET, RELAY = archive("direct "), archive("relay ")


class FetchTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.target = self.root / "zet.zip"
        self.target.write_bytes(b"held")
        curl = self.root / "curl"
        curl.write_text("""#!/bin/sh
for url; do :; done
case "$url" in *workers.dev*) from=relay;; *) from=zet;; esac
echo $from >> "$ROOT/asked"
while [ "$1" != -o ]; do shift; done
[ -f "$ROOT/$from" ] || { echo partial > "$2"; exit 28; }
cat "$ROOT/headers"
cp "$ROOT/$from" "$2"
""")
        curl.chmod(0o755)
        self.serve(age=60)

    def serve(self, zet=None, relay=None, age=None):
        for name, body in (("zet", zet), ("relay", relay)):
            if body is not None:
                (self.root / name).write_bytes(body)
        if age is not None:
            (self.root / "headers").write_text(f"HTTP/2 200\r\nx-fetched-at: {int(time.time()) - age}\r\n\r\n")

    def fetch(self):
        env = {**os.environ, "ROOT": str(self.root), "PATH": f"{self.root}:{os.environ['PATH']}"}
        run = subprocess.run([sys.executable, str(SCRIPT), str(self.target)], env=env, capture_output=True, text=True)
        self.assertFalse(Path(f"{self.target}.part").exists())
        self.asked = (self.root / "asked").read_text().split()
        return run

    def refused(self, reason):
        run = self.fetch()
        self.assertEqual(run.returncode, 1)
        self.assertIn(reason, run.stdout)
        self.assertIn("::error::", run.stderr)
        self.assertEqual(self.target.read_bytes(), b"held")
        self.assertEqual(self.asked, ["zet", "relay"])
        (self.root / "asked").unlink()

    def test_zet_first_and_the_relay_is_not_asked(self):
        self.serve(zet=ZET, relay=RELAY)
        self.assertEqual(self.fetch().returncode, 0)
        self.assertEqual((self.target.read_bytes(), self.asked), (ZET, ["zet"]))

    def test_blocked_or_garbled_zet_falls_back_to_the_relays_exact_bytes(self):
        self.serve(relay=RELAY)
        run = self.fetch()
        self.assertEqual((run.returncode, self.target.read_bytes()), (0, RELAY))
        self.assertIn("ZET timetable from relay", run.stdout)
        self.serve(zet=b"<html>blocked</html>")
        self.assertEqual((self.fetch().returncode, self.target.read_bytes()), (0, RELAY))

    def test_both_failing_keeps_the_held_file(self):
        self.refused("relay refused: curl 28")

    def test_garbage_partial_and_damaged_relay_copies_are_refused(self):
        damaged = bytearray(RELAY)
        damaged[60] ^= 0xFF
        for body in (b"<html>blocked</html>", b"", RELAY[:-40], bytes(damaged)):
            self.serve(relay=body)
            self.refused("ZET timetable from relay refused")

    def test_stale_or_undated_relay_copies_are_refused(self):
        self.serve(relay=RELAY, age=1000)
        self.refused("undated or stale")
        (self.root / "headers").write_text("HTTP/2 200\r\n\r\n")
        self.refused("undated or stale")


class WiringTests(unittest.TestCase):
    def test_every_caller_names_the_deployed_relay(self):
        for path in ("scripts/fetch_zet.py", "lib/gtfs-rt.ts", "transit/src/gtfs_rt.rs",
                     ".github/workflows/health-watchdog.yml", "workers/zet-relay/README.md"):
            self.assertIn("https://doseg-zet-relay.mislavjc.workers.dev", (ROOT / path).read_text(), path)


if __name__ == "__main__":
    unittest.main()
