"""Remind us to check lines ZET suspended or shortened without saying until when.
They stay that way on the site until someone edits lib/suspensions.json."""

import json
import os
import sys
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

LIST = Path(__file__).resolve().parent.parent / "lib" / "suspensions.json"


def due(entries, today):
    return [f"line {entry['broj']}: check whether ZET's change since {entry['first']} still holds "
            f"({entry['source']}), then remove it from lib/suspensions.json or move its review date"
            for entry in entries if entry["last"] is None and entry["review"] <= today]


if __name__ == "__main__":
    found = "; ".join(due(json.loads(LIST.read_text()), datetime.now(ZoneInfo("Europe/Zagreb")).date().isoformat()))
    if found:
        with open(os.environ["GITHUB_OUTPUT"], "a") as out:
            print(f"problems={found}", file=out)
        sys.exit(f"::error::{found}")
    print("suspensions: none due for review")
