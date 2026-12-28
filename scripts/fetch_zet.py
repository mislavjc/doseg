"""Download ZET's timetable: ZET first, then the relay (workers/zet-relay).

Writes the file only when it is a whole, intact archive. Callers still validate
the schedule itself.
"""

import hashlib
import os
import re
import subprocess
import sys
import time
from zipfile import BadZipFile, ZipFile

SOURCES = (("zet.hr", "https://zet.hr/gtfs-scheduled/latest"),
           ("relay", "https://doseg-zet-relay.mislavjc.workers.dev/gtfs-scheduled/latest"))
# The relay keeps a copy for 5 minutes.
RELAY_MAX_AGE = 900


def refusal(name, path, headers):
    try:
        with ZipFile(path) as archive:
            damaged = archive.testzip()
    except (BadZipFile, OSError, EOFError) as error:
        return f"not an intact archive ({error})"
    if damaged:
        return f"{damaged} is damaged"
    if name == "relay":
        fetched = re.findall(r"(?im)^x-fetched-at: *(\d+)", headers)
        if not fetched or abs(time.time() - int(fetched[-1])) > RELAY_MAX_AGE:
            return f"copy is undated or stale (fetched {fetched[-1] if fetched else 'unknown'})"
    return None


def download(name, url, path):
    run = subprocess.run(["curl", "-fsSL", "--connect-timeout", "10", "--max-time", "300", "--retry", "3",
                          "--retry-delay", "5", "-D", "-", "-o", path, url], stdout=subprocess.PIPE, text=True)
    if run.returncode:
        return f"curl {run.returncode}"
    return refusal(name, path, run.stdout)


def fetch(target):
    part = f"{target}.part"
    try:
        for name, url in SOURCES:
            problem = download(name, url, part)
            if problem:
                print(f"::warning::ZET timetable from {name} refused: {problem}")
                continue
            with open(part, "rb") as body:
                digest = hashlib.file_digest(body, "sha256").hexdigest()
            print(f"ZET timetable from {name}: {os.path.getsize(part)} bytes, sha256 {digest}")
            os.replace(part, target)
            return
    finally:
        if os.path.exists(part):
            os.remove(part)
    sys.exit("::error::ZET timetable could not be downloaded from ZET or the relay")


if __name__ == "__main__":
    fetch(sys.argv[1])
