"""Remind us to check lines ZET suspended or shortened without saying until when.
They stay that way on the site until someone edits lib/suspensions.json."""

import json
import os
import sys
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

LIST = Path(__file__).resolve().parent.parent / "lib" / "suspensions.json"


def due(changes, today):
    return [f"line {', '.join(line['broj'] for line in change['lines'])}: check whether ZET's change since "
            f"{change['first']} still holds ({change['source']}), then end it in lib/suspensions.json or move "
            f"its review date"
            for change in changes if change["last"] is None and change["review"] <= today]


if __name__ == "__main__":
    found = "; ".join(due(json.loads(LIST.read_text())["changes"], datetime.now(ZoneInfo("Europe/Zagreb")).date().isoformat()))
    if found:
        with open(os.environ["GITHUB_OUTPUT"], "a") as out:
            print(f"problems={found}", file=out)
        sys.exit(f"::error::{found}")
    print("suspensions: none due for review")
